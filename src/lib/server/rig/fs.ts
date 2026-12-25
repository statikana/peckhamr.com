/**
 * Read-only access to the rig's file system, for the browser at /cosmo/rig.
 *
 * Runs in its own process (server/files/main.ts) as the unprivileged user `rig-files`, not in the
 * site: what it can read is whatever that user may read, so system secrets (sops, SSH keys,
 * /etc/shadow, the site's databases) are out of reach by file permission. On top of that this
 * refuses kernel folders and anything named like a key or password file.
 *
 * Nothing here writes.
 */
import { constants } from 'node:fs';
import { access, lstat, readdir, readlink, realpath, stat, statfs } from 'node:fs/promises';
import { posix } from 'node:path';
import { setImmediate as breathe } from 'node:timers/promises';
import type { ZipItem } from '../platform/zipStream.ts';

export class RigFsError extends Error {
	readonly status: number;
	constructor(message: string, status: number) {
		super(message);
		this.status = status;
	}
}

export interface RigEntry {
	name: string;
	/** 'link' keeps the link itself visible; `dir` says whether it leads to a folder. */
	type: 'dir' | 'file' | 'link' | 'other';
	size: number;
	mtime: number;
	mode: number;
	dir?: boolean;
	target?: string;
	/** Can't be opened: no permission, a kernel folder, or it looks like a secret. */
	locked?: 'permission' | 'system' | 'secret';
}

export interface Place {
	label: string;
	path: string;
	note?: string;
}

export const MAX_ENTRIES = 50_000;
export const MAX_HITS = 1_000;
const SYSTEM = ['/proc', '/sys', '/dev', '/run'];
/** Compared in lower case: Windows disks don't tell `Cookies` from `cookies`. */
const SECRET_DIRS = new Set(
	'.ssh .gnupg .aws .azure .kube .docker .password-store .mozilla .copilot .claude .codex .rclone sops gh rclone 1password bitwarden'.split(' ')
);
const SECRET_FILE = new RegExp(
	`^(${[
		'\\.env(\\..+)?', '.+\\.(pem|key|p12|pfx|ppk|kdbx|age|rdp)', 'id_(rsa|dsa|ecdsa|ed25519)(_sk)?', 'ssfn\\d+',
		'\\.(netrc|pgpass|git-credentials|npmrc|pypirc|htpasswd)', '\\.\\w*_history', 'consolehost_history\\.txt', '_netrc',
		// browsers, launchers, wallets
		'login data.*', 'web data.*', '.*cookies(-journal)?(\\..+)?', 'local state', 'vpn tokens.*', '.*refresh_?token.*', 'logins\\.json', 'key[34]\\.db', 'cookies\\.sqlite.*', 'wallet\\.dat',
		'loginusers\\.vdf', 'config\\.vdf', 'launcher_accounts.*\\.json', 'launcher_msa_credentials.*',
		// Windows: registry hives, and memory written to disk
		'ntuser\\.dat.*', 'usrclass\\.dat.*', '(pagefile|swapfile|hiberfil)\\.sys', '(un|auto)attend\\.xml', '.+\\.dmp'
	].join('|')})$`,
	'i'
);
/** Folders that hold sign-ins, but only inside a Windows profile's AppData. */
const APPDATA_DIRS = new Set(
	`user data|mozilla|firefox|credentials|vault|protect|crypto|systemcertificates|tokenbroker|identitycache|oneauth|leveldb|local storage
	|session storage|indexeddb|network|webcache|inetcookies|discord|slack|signal|telegram desktop|thunderbird|opera software|github cli|gcloud|nuget`.split(/\s*\|\s*/)
);
/**
 * Most Windows apps keep a small browser of their own in AppData, cookies included, so there it goes
 * by pattern. Closing a harmless file by mistake costs little; game saves don't match.
 */
const APPDATA_DIR_LIKE = /(webview|webcache|browsercache|web-engine|htmlcache|cef(cache|_?cache)?$|cookie|session|storage|credential|token|privatesettings|^(auth|cache_data|extensions?)$)/;
const APPDATA_FILE_LIKE = /(cookie|token|credential|oauth|passw|secret|login|session|account|privateregistry|\bauth|\.ldb$)/;
const WINDOWS_SECRET = /\/(windows\/(system32|syswow64)\/config|windows\/repair|programdata\/microsoft\/(crypto|vault|wlansvc|protect|netframework)|windows\/panther)(\/|$)/;

const isSystem = (p: string) => SYSTEM.some((s) => p === s || p.startsWith(s + '/'));
export function isSecret(path: string): boolean {
	const p = path.toLowerCase();
	const parts = p.split('/');
	if (parts.some((x) => SECRET_DIRS.has(x)) || SECRET_FILE.test(parts[parts.length - 1]) || WINDOWS_SECRET.test(p)) return true;
	const app = parts.indexOf('appdata');
	if (app < 0) return false;
	const below = parts.slice(app + 1);
	return below.some((x) => APPDATA_DIRS.has(x) || APPDATA_DIR_LIKE.test(x)) || APPDATA_FILE_LIKE.test(below[below.length - 1] ?? '');
}
function lockOf(p: string): 'system' | 'secret' | undefined {
	return isSystem(p) ? 'system' : isSecret(p) ? 'secret' : undefined;
}

function fail(err: unknown): never {
	if (err instanceof RigFsError) throw err;
	const code = (err as NodeJS.ErrnoException)?.code;
	if (code === 'ENOENT' || code === 'ENOTDIR') throw new RigFsError("That file or folder isn't there", 404);
	if (code === 'EACCES' || code === 'EPERM') throw new RigFsError('No permission to open this', 403);
	if (code === 'ELOOP') throw new RigFsError('This link goes in circles', 400);
	if (code === 'ENAMETOOLONG') throw new RigFsError('That path is too long', 400);
	throw err;
}

/** An absolute path with `.`, `..` and doubled slashes resolved. */
export function cleanPath(raw: string | null | undefined): string {
	const p = raw ?? '';
	if (!p.startsWith('/') || p.includes('\0')) throw new RigFsError('A full path is needed', 400);
	const n = posix.normalize(p);
	return n.length > 1 && n.endsWith('/') ? n.slice(0, -1) : n;
}

/**
 * Windows disks also open files by a short name that no listing shows (`LOGIND~1` for `Login Data`),
 * which would walk around the checks above. So a name with a `~` has to be one its folder lists.
 */
async function listedNames(real: string): Promise<void> {
	const parts = real.split('/');
	for (let i = 1; i < parts.length; i++) {
		if (!parts[i].includes('~')) continue;
		const names = await readdir(parts.slice(0, i).join('/') || '/').catch(fail);
		if (!names.includes(parts[i])) throw new RigFsError('Use the full name, not the short Windows one', 400);
	}
}

/** Follow links to the real path, then refuse the ones that are off limits. */
export async function openable(raw: string | null | undefined): Promise<string> {
	const clean = cleanPath(raw);
	const real = await realpath(clean).catch(fail);
	const lock = lockOf(real) ?? lockOf(clean);
	if (lock === 'system') throw new RigFsError("This is a kernel folder, not files on disk, so it isn't shown", 403);
	if (lock === 'secret') throw new RigFsError('This looks like a key or password file, so it stays closed', 403);
	await listedNames(real);
	return real;
}

async function describe(dir: string, name: string): Promise<RigEntry | null> {
	const full = posix.join(dir, name);
	let st;
	try {
		st = await lstat(full);
	} catch (err) {
		// Gone since the folder was read, or not ours to look at.
		if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
		return { name, type: 'other', size: 0, mtime: 0, mode: 0, locked: 'permission' };
	}
	const type = st.isDirectory() ? 'dir' : st.isFile() ? 'file' : st.isSymbolicLink() ? 'link' : 'other';
	const e: RigEntry = { name, type, size: type === 'dir' ? 0 : st.size, mtime: Math.round(st.mtimeMs), mode: st.mode & 0o7777 };
	const lock = lockOf(full);
	if (lock) e.locked = lock;
	if (type === 'link') {
		e.target = await readlink(full).catch(() => '');
		const to = await stat(full).catch(() => null);
		e.size = to?.isFile() ? to.size : 0;
		if (to?.isDirectory()) e.dir = true;
		if (!to) e.locked ??= 'permission';
	} else if (!lock && (type === 'dir' || type === 'file')) {
		// World-readable is the common case; only ask the kernel (which knows ACLs) otherwise.
		const need = type === 'dir' ? 0o5 : 0o4;
		if ((st.mode & need) !== need) {
			const want = type === 'dir' ? constants.R_OK | constants.X_OK : constants.R_OK;
			if (!(await access(full, want).then(() => true, () => false))) e.locked = 'permission';
		}
	}
	return e;
}

async function inBatches<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
	const out: R[] = [];
	for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
	return out;
}

export async function list(raw: string | null): Promise<{ path: string; real: string; entries: RigEntry[]; truncated: boolean }> {
	const path = cleanPath(raw);
	const real = await openable(path);
	const names = await readdir(real).catch(fail);
	const entries = (await inBatches(names.slice(0, MAX_ENTRIES), 128, (n) => describe(real, n))).filter((e) => e !== null);
	return { path, real, entries, truncated: names.length > MAX_ENTRIES };
}

export async function info(raw: string | null): Promise<{ path: string; real: string; entry: RigEntry }> {
	const path = cleanPath(raw);
	const real = await openable(path);
	const entry = real === '/' ? { name: '/', type: 'dir' as const, size: 0, mtime: 0, mode: 0o755 } : await describe(posix.dirname(real), posix.basename(real));
	if (!entry) throw new RigFsError("That file or folder isn't there", 404);
	return { path, real, entry: { ...entry, name: posix.basename(path) || '/' } };
}

/** Folders inside a folder that a walk may enter. Never follows links. */
async function walkable(dir: string, signal?: AbortSignal): Promise<{ dirs: string[]; files: string[]; links: string[]; locked: string[] } | null> {
	const found = await readdir(dir, { withFileTypes: true }).catch(() => null);
	if (!found) return null;
	const out = { dirs: [] as string[], files: [] as string[], links: [] as string[], locked: [] as string[] };
	let n = 0;
	for (const d of found) {
		// Some folders hold hundreds of thousands of names; let other requests in between.
		if (++n % 2048 === 0) {
			await breathe();
			signal?.throwIfAborted();
		}
		const full = dir === '/' ? `/${d.name}` : `${dir}/${d.name}`;
		if (lockOf(full)) out.locked.push(full);
		else if (d.isDirectory()) out.dirs.push(full);
		else if (d.isFile()) out.files.push(full);
		else if (d.isSymbolicLink()) out.links.push(full);
	}
	return out;
}

/** `*` and `?` make a pattern for the whole name; otherwise every word has to appear in it. */
export function nameMatcher(query: string): (name: string) => boolean {
	const q = query.trim().toLowerCase();
	if (/[*?]/.test(q)) {
		const re = new RegExp(`^${q.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.')}$`, 'i');
		return (name) => re.test(name);
	}
	const words = q.split(/\s+/).filter(Boolean);
	return (name) => {
		const n = name.toLowerCase();
		return words.every((w) => n.includes(w));
	};
}

export type SearchLine =
	| { hit: RigEntry & { path: string } }
	| { scanned: number; at: string }
	| { done: true; scanned: number; hits: number; more: boolean; skipped: number };

/** Find by name below a folder, nearest first. */
export async function* search(raw: string | null, query: string, hidden: boolean, signal?: AbortSignal): AsyncGenerator<SearchLine> {
	if (!query.trim()) throw new RigFsError('Type something to search for', 400);
	const root = await openable(raw);
	const match = nameMatcher(query);
	let queue = [root];
	let scanned = 0;
	let hits = 0;
	let skipped = 0;
	let told = Date.now();
	while (queue.length) {
		const next: string[] = [];
		for (const dir of queue) {
			signal?.throwIfAborted();
			const found = await walkable(dir, signal);
			if (!found) {
				skipped++;
				continue;
			}
			for (const full of [...found.dirs, ...found.files, ...found.links]) {
				const name = posix.basename(full);
				if (!hidden && name.startsWith('.')) continue;
				scanned++;
				if (!match(name)) continue;
				const e = await describe(dir, name);
				if (!e) continue;
				yield { hit: { ...e, path: full } };
				if (++hits >= MAX_HITS) {
					yield { done: true, scanned, hits, more: true, skipped };
					return;
				}
			}
			for (const d of found.dirs) if (hidden || !posix.basename(d).startsWith('.')) next.push(d);
			if (Date.now() - told > 400) {
				told = Date.now();
				yield { scanned, at: dir };
			}
		}
		queue = next;
	}
	yield { done: true, scanned, hits, more: false, skipped };
}

interface Total {
	bytes: number;
	files: number;
	/** Folders that couldn't be read, so the total is a minimum. */
	skipped: number;
}
export type SizeLine = ({ name: string; partial?: true } & Total) | ({ done: true } & Total);

/** Folder totals from earlier walks, so stepping into a measured folder is instant. */
const measured = new Map<string, Total & { at: number }>();
const MEASURED_MS = 15 * 60_000;
const MEASURED_MAX = 300_000;
function remember(dir: string, t: Total) {
	if (measured.size >= MEASURED_MAX) measured.clear();
	measured.set(dir, { ...t, at: Date.now() });
}

/**
 * Sizes of the folders directly inside `raw`, one line each as they finish, with progress between.
 * `signal` stops it between batches: a walk can go a long time without a line to send.
 */
export async function* sizes(raw: string | null, signal?: AbortSignal): AsyncGenerator<SizeLine> {
	const root = await openable(raw);
	const top = await walkable(root, signal);
	if (!top) throw new RigFsError('No permission to open this', 403);
	const total: Total = { bytes: 0, files: 0, skipped: 0 };
	/** Files with several names count once. */
	const seen = new Set<string>();
	const live: Total = { bytes: 0, files: 0, skipped: 0 };
	let told = Date.now();

	async function addFiles(files: string[], into: Total) {
		const stats = await inBatches(files, 64, (f) => {
			signal?.throwIfAborted();
			return lstat(f).catch(() => null);
		});
		for (const st of stats) {
			if (!st) continue;
			if (st.nlink > 1) {
				const id = `${st.dev}:${st.ino}`;
				if (seen.has(id)) continue;
				seen.add(id);
			}
			into.bytes += st.size;
			into.files++;
			live.bytes += st.size;
			live.files++;
		}
	}
	async function* measure(dir: string, name: string): AsyncGenerator<SizeLine, Total> {
		const had = measured.get(dir);
		if (had && Date.now() - had.at < MEASURED_MS) {
			live.bytes += had.bytes;
			live.files += had.files;
			return { bytes: had.bytes, files: had.files, skipped: had.skipped };
		}
		signal?.throwIfAborted();
		const t: Total = { bytes: 0, files: 0, skipped: 0 };
		const found = await walkable(dir, signal);
		if (!found) return { ...t, skipped: 1 };
		await addFiles(found.files, t);
		for (const d of found.dirs) {
			const sub = yield* measure(d, name);
			t.bytes += sub.bytes;
			t.files += sub.files;
			t.skipped += sub.skipped;
		}
		if (Date.now() - told > 400) {
			told = Date.now();
			yield { name, partial: true, ...live };
		}
		remember(dir, t);
		return t;
	}

	await addFiles(top.files, total);
	for (const d of top.dirs) {
		const name = posix.basename(d);
		Object.assign(live, { bytes: 0, files: 0, skipped: 0 });
		const t = yield* measure(d, name);
		yield { name, ...t };
		total.bytes += t.bytes;
		total.files += t.files;
		total.skipped += t.skipped;
	}
	yield { done: true, ...total };
}

/** Everything under the chosen paths, for a zip. What had to be left out is listed in a note inside. */
export async function* zipItems(raw: string[]): AsyncGenerator<ZipItem> {
	const left: string[] = [];
	const used = new Set<string>();
	const roots = [];
	for (const p of raw) roots.push({ real: await openable(p), name: posix.basename(cleanPath(p)) || 'rig' });

	async function* file(full: string, name: string): AsyncGenerator<ZipItem> {
		const st = await lstat(full).catch(() => null);
		if (st?.isFile() && (await access(full, constants.R_OK).then(() => true, () => false))) yield { name, mtime: st.mtimeMs, file: { path: full, size: st.size } };
		else left.push(full);
	}
	async function* folder(dir: string, name: string): AsyncGenerator<ZipItem> {
		const found = await walkable(dir);
		if (!found) {
			left.push(dir);
			return;
		}
		yield { name: `${name}/`, mtime: (await lstat(dir)).mtimeMs };
		left.push(...found.locked, ...found.links);
		for (const f of found.files) yield* file(f, `${name}/${posix.basename(f)}`);
		for (const d of found.dirs) yield* folder(d, `${name}/${posix.basename(d)}`);
	}
	for (const r of roots) {
		let name = r.name;
		for (let i = 2; used.has(name); i++) name = `${r.name} (${i})`;
		used.add(name);
		const st = await stat(r.real).catch(fail);
		yield* st.isDirectory() ? folder(r.real, name) : file(r.real, name);
	}
	if (left.length) {
		yield {
			name: 'LEFT OUT.txt',
			mtime: Date.now(),
			data: Buffer.from(`Not in this zip (links, locked or unreadable):\n\n${left.join('\n')}\n`)
		};
	}
}

export async function places(all: Place[]): Promise<Array<Place & { online: boolean; size: number; used: number; free: number }>> {
	return Promise.all(
		all.map(async (p) => {
			try {
				const [fs, here, up] = await Promise.all([statfs(p.path), stat(p.path), stat(posix.dirname(p.path))]);
				// A disk that isn't mounted leaves an empty folder on its parent's file system.
				const online = !p.path.startsWith('/mnt/') || here.dev !== up.dev;
				return { ...p, online, size: fs.blocks * fs.bsize, used: (fs.blocks - fs.bfree) * fs.bsize, free: fs.bavail * fs.bsize };
			} catch {
				return { ...p, online: false, size: 0, used: 0, free: 0 };
			}
		})
	);
}
