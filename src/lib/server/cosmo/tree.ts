/**
 * Cosmo as a real folder. The files are ordinary files at ordinary paths under `root`
 * (/srv/cosmo on the rig), and anything may change them: the site, SSH, the laptop's mount.
 * The folder is the truth; drive_files and drive_folders are its index, plus what a folder can't
 * hold (ids, stars, descriptions, share links, extracted text).
 *
 * The rest of the site edits the index as it always has. `sync()` then makes both sides agree,
 * from a record of where each row was on disk the last time they did:
 *
 *   pull   disk -> index. Rows are matched by path, then by the file's own identity (inode and
 *          birth time), so something moved over SSH keeps its row and its links. New files get
 *          rows; vanished ones wait in drive_missing for 30 days in case they come back.
 *   push   index -> disk. Creates, renames and trashes until every row is where its name and
 *          folder say, and moves freshly uploaded blobs in.
 *
 * Every step is safe to interrupt: the next sync sees the difference and finishes it.
 *
 *   <root>/.cosmo      marks a set-up folder. Without it, a missing disk would look like "all deleted"
 *   <root>/.trash      trashed items, each in a folder named after its id
 *   <root>/.incoming   files being written
 */
import { randomUUID } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { chmod, copyFile, link, lstat, mkdir, readdir, readFile, rename, rm, rmdir, unlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { mimeOf } from '../../cosmo/rig/fileTypes.ts';
import { randomHex } from '../platform/crypto.ts';
import { deleteKeysForTarget } from './keys.ts';
import { FileStore, StoredFile, StoredFileBody, writeValue, type PutValue, type Range } from '../platform/fileStore.ts';

export const COSMO_KEY = 'cosmo:';
const MARKER = '.cosmo';
const TRASH = '.trash';
const INCOMING = '.incoming';
const SETTING_UP = 'Setting up.';
const RESERVED = new Set([MARKER, TRASH, INCOMING]);
const FULL_EVERY_MS = 5 * 60_000;
export const MISSING_KEEP_MS = 30 * 24 * 3600 * 1000;

/** Droppings of editors, file managers and half-finished copies. */
const IGNORE = /^(\.DS_Store|\._.*|Thumbs\.db|desktop\.ini|\.directory|~\$.*|\.~lock\..*#|\.fuse_hidden.*|\.nfs.*|\.goutputstream-.*|\..*\.sw[a-z]|.*~|.*\.(part|crdownload|tmp-cosmo))$/i;

interface FolderRow {
	id: string;
	parent_id: string;
	name: string;
	trashed_at: number;
	disk_path: string;
	disk_id: string;
}
interface FileRow {
	id: string;
	folder_id: string;
	name: string;
	mime_type: string;
	size_bytes: number;
	r2_key: string;
	trashed_at: number;
	updated_at: number;
	disk_id: string;
	disk_mtime: number;
}
interface Entry {
	name: string;
	dir: boolean;
	diskId: string;
	size: number;
	mtime: number;
	born: number;
}

const has = (e: unknown, ...codes: string[]) => codes.includes((e as NodeJS.ErrnoException)?.code ?? '');
const diskIdOf = (st: BigIntStats) => `${st.ino}:${st.birthtimeNs / 1_000_000n}`;
const pathOfKey = (key: string) => (key.startsWith(COSMO_KEY) ? key.slice(COSMO_KEY.length) : '');
const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${randomHex(5)}`;

/** A name the disk accepts: no slashes, not `.` or `..`, at most 255 bytes, not one of ours. */
export function diskName(name: string, atRoot = false): string {
	let n = name.replace(/[\0-\x1f/]/g, ' ').trim();
	if (!n || n === '.' || n === '..') n = 'Untitled';
	if (atRoot && RESERVED.has(n)) n = `_${n}`;
	if (IGNORE.test(n)) n = `_${n}`.replace(/~$/, '_').replace(/\.(part|crdownload|tmp-cosmo)$/i, '.$1_');
	const dot = n.lastIndexOf('.');
	const ext = dot > 0 && n.length - dot <= 12 ? n.slice(dot) : '';
	let stem = ext ? n.slice(0, dot) : n;
	// leave room for " (2)"
	while (Buffer.byteLength(stem + ext) > 245) stem = [...stem].slice(0, -1).join('');
	return stem + ext;
}

export function numbered(name: string, n: number): string {
	const dot = name.lastIndexOf('.');
	return n < 2 ? name : dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
}

export class CosmoTree {
	readonly root: string;
	readonly ownerId: string;
	readonly #db: Database;
	readonly #bucket: FileStore;
	/** What each folder held when last read, reused while its own mtime stays the same. */
	#seen = new Map<string, { mtime: bigint; entries: Entry[] }>();
	#fullAt = 0;
	#queue: Promise<unknown> = Promise.resolve();
	#ready = false;
	#keepBlobs = false;

	constructor(root: string, db: Database, bucket: FileStore, ownerId: string) {
		this.root = root;
		this.#db = db;
		this.#bucket = bucket;
		this.ownerId = ownerId;
	}

	abs(rel: string): string {
		return safeJoin(this.root, rel);
	}

	/** One at a time: everything that reads or changes both sides goes through here. */
	#lock<T>(fn: () => Promise<T>): Promise<T> {
		const run = this.#queue.then(fn, fn);
		this.#queue = run.catch(() => {});
		return run;
	}

	/** Bring both sides into agreement. `full` also rereads every file's size and date. */
	sync(options: { full?: boolean; folderId?: string } = {}): Promise<void> {
		return this.#lock(async () => {
			await this.#setUp();
			if (options.folderId !== undefined) await this.#forget(options.folderId);
			await this.#pull(options.full);
			await this.#push();
		});
	}

	/** Make a change to the index with nothing else running, then carry it out on disk. */
	change<T>(fn: () => Promise<T>): Promise<T> {
		return this.#lock(async () => {
			await this.#setUp();
			await this.#pull();
			const out = await fn();
			await this.#push();
			return out;
		});
	}

	async #setUp() {
		if (this.#ready) {
			// Cheap, and the difference between "disk gone" and "everything deleted".
			await lstat(this.abs(MARKER)).catch(() => {
				this.#ready = false;
			});
			if (this.#ready) return;
		}
		const marked = await readFile(this.abs(MARKER), 'utf8').catch(() => null);
		const fresh = marked === null || marked.startsWith(SETTING_UP);
		if (marked === null) {
			const known = await this.#db.prepare("SELECT COUNT(*) AS n FROM drive_files WHERE r2_key LIKE 'cosmo:%'").first<{ n: number }>();
			if (known?.n) throw new Error(`Cosmo's folder (${this.root}) isn't there. Is its disk mounted?`);
			await mkdir(this.root, { recursive: true });
			await writeFile(this.abs(MARKER), SETTING_UP);
		}
		await mkdir(this.abs(TRASH), { recursive: true });
		await mkdir(this.abs(INCOMING), { recursive: true });
		for (const n of await readdir(this.abs(INCOMING))) await rm(this.abs(join(INCOMING, n)), { recursive: true, force: true });
		if (fresh) {
			// The first run copies every file in and leaves the old blobs alone, as a way back.
			this.#keepBlobs = true;
			await this.#push();
			await writeFile(this.abs(MARKER), `Cosmo's folder. The site keeps its index in step with it; see docs/operations.md.\nSet up ${new Date().toISOString()}\n`);
			this.#keepBlobs = false;
		}
		this.#ready = true;
	}

	// ------------------------------------------------------------------ disk -> index

	async #forget(folderId: string) {
		if (!folderId) return void this.#seen.delete('');
		const row = await this.#db.prepare('SELECT disk_path FROM drive_folders WHERE id = ?').bind(folderId).first<{ disk_path: string }>();
		if (row) this.#seen.delete(row.disk_path);
	}

	async #read(rel: string): Promise<Entry[]> {
		const dir = this.abs(rel);
		const st = await lstat(dir, { bigint: true });
		const had = this.#seen.get(rel);
		if (had && had.mtime === st.mtimeNs) return had.entries;
		const entries: Entry[] = [];
		const names = await readdir(dir);
		for (let i = 0; i < names.length; i += 64) {
			const stats = await Promise.all(names.slice(i, i + 64).map((n) => lstat(join(dir, n), { bigint: true }).catch(() => null)));
			stats.forEach((s, k) => {
				const name = names[i + k];
				if (!s || (!s.isDirectory() && !s.isFile()) || IGNORE.test(name) || (!rel && RESERVED.has(name))) return;
				entries.push({ name, dir: s.isDirectory(), diskId: diskIdOf(s), size: Number(s.size), mtime: Number(s.mtimeMs), born: Number(s.birthtimeMs) });
			});
		}
		// Folder times only tick every few milliseconds. One changed just now could change again without
		// showing it, so such a reading isn't reused.
		const fresh = Date.now() - Number(st.mtimeMs) < 1000;
		this.#seen.set(rel, { mtime: fresh ? -1n : st.mtimeNs, entries });
		return entries;
	}

	async #pull(full = false) {
		if (full || Date.now() - this.#fullAt > FULL_EVERY_MS) {
			this.#seen.clear();
			this.#fullAt = Date.now();
		}
		const disk = new Map<string, Entry>();
		const walk = async (rel: string) => {
			let entries: Entry[];
			try {
				entries = await this.#read(rel);
			} catch (err) {
				if (rel && has(err, 'ENOENT', 'ENOTDIR')) return;
				throw err;
			}
			for (const e of entries) {
				const p = rel ? `${rel}/${e.name}` : e.name;
				disk.set(p, e);
				if (e.dir) await walk(p);
			}
		};
		await walk('');
		for (const dir of this.#seen.keys()) if (dir && !disk.has(dir)) this.#seen.delete(dir);

		const { folders, files } = await this.#rows();
		const stmts: Statement[] = [];
		const taken = new Set<string>();

		/** Which path each row is at now: where it was, else wherever that same file went. */
		const place = <T extends { id: string; disk_id: string; trashed_at: number }>(rows: T[], pathOf: (r: T) => string, dir: boolean) => {
			const at = new Map<string, string>();
			const live = rows.filter((r) => !r.trashed_at && pathOf(r));
			const lost: T[] = [];
			for (const r of live) {
				const p = pathOf(r);
				const e = disk.get(p);
				if (e && e.dir === dir && !taken.has(p)) {
					at.set(r.id, p);
					taken.add(p);
				} else lost.push(r);
			}
			if (lost.length) {
				const byDiskId = new Map<string, string>();
				for (const [p, e] of disk) if (e.dir === dir && !taken.has(p)) byDiskId.set(e.diskId, p);
				for (const r of lost) {
					const p = r.disk_id ? byDiskId.get(r.disk_id) : undefined;
					if (p === undefined || taken.has(p)) continue;
					at.set(r.id, p);
					taken.add(p);
				}
			}
			return at;
		};

		const now = Date.now();
		const missing = (await this.#db.prepare('SELECT * FROM drive_missing').all<{ id: string; kind: string; path: string; disk_id: string; row_json: string }>()).results;
		const revive = (kind: string, path: string, e: Entry) => {
			const i = missing.findIndex((m) => m.kind === kind && (m.disk_id === e.diskId || m.path === path));
			return i < 0 ? null : missing.splice(i, 1)[0];
		};
		const vanish = (kind: 'file' | 'folder', table: string, row: { id: string; disk_id: string }, path: string) => {
			stmts.push(
				this.#db.prepare('INSERT OR REPLACE INTO drive_missing (id, kind, path, disk_id, row_json, missing_since) VALUES (?, ?, ?, ?, ?, ?)').bind(row.id, kind, path, row.disk_id, JSON.stringify(row), now),
				this.#db.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(row.id)
			);
		};

		// Folders first: files need their ids.
		const folderAt = place(folders, (f) => f.disk_path, true);
		const idOf = new Map<string, string>([['', '']]);
		for (const [id, p] of folderAt) idOf.set(p, id);
		const dirs = [...disk].filter(([, e]) => e.dir).sort(([a], [b]) => (a < b ? -1 : 1));
		for (const [p, e] of dirs) {
			if (idOf.has(p)) continue;
			const back = revive('folder', p, e);
			const old = back ? (JSON.parse(back.row_json) as Record<string, unknown>) : {};
			const id = back?.id ?? newId('fld');
			idOf.set(p, id);
			stmts.push(
				this.#db
					.prepare(
						`INSERT OR REPLACE INTO drive_folders (id, parent_id, owner_id, name, color, starred, trashed_at, created_at, updated_at, disk_path, disk_id)
						 VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
					)
					.bind(id, idOf.get(parentOf(p)) ?? '', this.ownerId, e.name, old.color ?? '', old.starred ?? 0, old.created_at ?? Math.round(e.born || now), Math.round(e.mtime), p, e.diskId)
			);
			if (back) stmts.push(this.#db.prepare('DELETE FROM drive_missing WHERE id = ?').bind(id));
		}
		for (const f of folders) {
			if (f.trashed_at || !f.disk_path) continue;
			const p = folderAt.get(f.id);
			if (p === undefined) vanish('folder', 'drive_folders', f, f.disk_path);
			else if (p !== f.disk_path || disk.get(p)!.diskId !== f.disk_id) {
				const moved = p !== f.disk_path;
				// Its parent may only have moved along; the id lookup gives the right one either way.
				stmts.push(
					moved
						? this.#db.prepare('UPDATE drive_folders SET parent_id = ?, name = ?, disk_path = ?, disk_id = ? WHERE id = ?').bind(idOf.get(parentOf(p)) ?? '', posix.basename(p), p, disk.get(p)!.diskId, f.id)
						: this.#db.prepare('UPDATE drive_folders SET disk_id = ? WHERE id = ?').bind(disk.get(p)!.diskId, f.id)
				);
			}
		}

		const fileAt = place(files, (f) => pathOfKey(f.r2_key), false);
		for (const f of files) {
			const was = pathOfKey(f.r2_key);
			if (f.trashed_at || !was) continue;
			const p = fileAt.get(f.id);
			if (p === undefined) {
				vanish('file', 'drive_files', f, was);
				continue;
			}
			const e = disk.get(p)!;
			if (p !== was) {
				stmts.push(
					this.#db.prepare('UPDATE drive_files SET folder_id = ?, name = ?, r2_key = ? WHERE id = ?').bind(idOf.get(parentOf(p)) ?? '', e.name, COSMO_KEY + p, f.id)
				);
				if (e.name !== posix.basename(was)) stmts.push(this.#db.prepare('UPDATE drive_files SET mime_type = ? WHERE id = ?').bind(mimeOf(e.name), f.id));
			}
			const mtime = Math.round(e.mtime);
			if (e.size !== f.size_bytes || mtime !== f.disk_mtime) {
				stmts.push(
					this.#db.prepare("UPDATE drive_files SET size_bytes = ?, updated_at = ?, disk_id = ?, disk_mtime = ?, sha256 = '' WHERE id = ?").bind(e.size, mtime, e.diskId, mtime, f.id),
					// Text pulled from the old contents no longer applies.
					this.#db.prepare('DELETE FROM drive_file_text WHERE file_id = ?').bind(f.id)
				);
			} else if (e.diskId !== f.disk_id) stmts.push(this.#db.prepare('UPDATE drive_files SET disk_id = ? WHERE id = ?').bind(e.diskId, f.id));
		}
		for (const [p, e] of disk) {
			if (e.dir || taken.has(p)) continue;
			const back = revive('file', p, e);
			const old = back ? (JSON.parse(back.row_json) as Record<string, unknown>) : {};
			const id = back?.id ?? newId('fil');
			const mtime = Math.round(e.mtime);
			stmts.push(
				this.#db
					.prepare(
						`INSERT OR REPLACE INTO drive_files
						 (id, folder_id, owner_id, name, mime_type, size_bytes, r2_key, sha256, starred, description, source_device, trashed_at, created_at, updated_at, disk_id, disk_mtime)
						 VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, 0, ?, ?, ?, ?)`
					)
					.bind(id, idOf.get(parentOf(p)) ?? '', this.ownerId, e.name, mimeOf(e.name), e.size, COSMO_KEY + p, old.starred ?? 0, old.description ?? '', old.source_device ?? 'disk', old.created_at ?? Math.round(e.born || now), mtime, e.diskId, mtime)
			);
			if (back) stmts.push(this.#db.prepare('DELETE FROM drive_missing WHERE id = ?').bind(id));
		}
		if (stmts.length) await this.#db.batch(stmts);
	}

	async #rows(): Promise<{ folders: FolderRow[]; files: FileRow[] }> {
		// Whole rows: drive_missing keeps them to give back later.
		const [folders, files] = await Promise.all([
			this.#db.prepare('SELECT * FROM drive_folders WHERE owner_id = ?').bind(this.ownerId).all<FolderRow>(),
			this.#db.prepare('SELECT * FROM drive_files WHERE owner_id = ?').bind(this.ownerId).all<FileRow>()
		]);
		return { folders: folders.results, files: files.results };
	}

	// ------------------------------------------------------------------ index -> disk

	async #push() {
		const { folders, files } = await this.#rows();
		const byId = new Map(folders.map((f) => [f.id, f]));

		/** Current path of every folder, updated as parents move. */
		const settle = async (f: FolderRow, trail: Set<string>): Promise<string> => {
			if (done.has(f.id)) return f.disk_path;
			if (trail.has(f.id)) {
				// A loop can't be a folder tree; break it at the top.
				f.parent_id = '';
				await this.#db.prepare("UPDATE drive_folders SET parent_id = '' WHERE id = ?").bind(f.id).run();
			}
			trail.add(f.id);
			const dir = await this.#dirFor(f, f.parent_id, byId, (p) => settle(p, trail), 'drive_folders', 'parent_id');
			if (done.has(f.id)) return f.disk_path;
			const from = f.disk_path;
			const want = wanted(f.name, from, dir);
			if (!from || parentOf(from) !== dir || posix.basename(from) !== want) {
				const to = await this.#claim(dir, want, async (target) => {
					if (from) await renameNoClobber(this.abs(from), this.abs(target), true);
					else await mkdir(this.abs(target));
				});
				if (to === null) {
					// It was gone from disk: make it again.
					const again = await this.#claim(dir, want, (target) => mkdir(this.abs(target)));
					f.disk_path = again!;
				} else f.disk_path = to;
				f.name = posix.basename(f.disk_path);
				const st = await lstat(this.abs(f.disk_path), { bigint: true });
				f.disk_id = diskIdOf(st);
				const stmts = [this.#db.prepare('UPDATE drive_folders SET name = ?, disk_path = ?, disk_id = ? WHERE id = ?').bind(f.name, f.disk_path, f.disk_id, f.id)];
				if (from) {
					// Everything inside moved along.
					for (const o of folders) if (o !== f && o.disk_path.startsWith(`${from}/`)) {
						o.disk_path = f.disk_path + o.disk_path.slice(from.length);
						stmts.push(this.#db.prepare('UPDATE drive_folders SET disk_path = ? WHERE id = ?').bind(o.disk_path, o.id));
					}
					for (const o of files) {
						const p = pathOfKey(o.r2_key);
						if (!p.startsWith(`${from}/`)) continue;
						o.r2_key = COSMO_KEY + f.disk_path + p.slice(from.length);
						stmts.push(this.#db.prepare('UPDATE drive_files SET r2_key = ? WHERE id = ?').bind(o.r2_key, o.id));
					}
				}
				await this.#db.batch(stmts);
			}
			done.add(f.id);
			return f.disk_path;
		};
		const done = new Set<string>();
		for (const f of folders) await settle(f, new Set());

		for (const f of files) {
			const dir = await this.#dirFor(f, f.folder_id, byId, async (p) => p.disk_path, 'drive_files', 'folder_id');
			const from = pathOfKey(f.r2_key);
			const want = wanted(f.name, from, dir);
			if (from && parentOf(from) === dir && posix.basename(from) === want) continue;
			let to: string | null;
			if (from) to = await this.#claim(dir, want, (target) => renameNoClobber(this.abs(from), this.abs(target), false));
			else to = await this.#adopt(f, dir, want);
			if (to === null) {
				console.error(`[cosmo] ${f.id} (${f.name}): its contents are gone from ${from || f.r2_key}`);
				await this.#db.batch([
					this.#db.prepare('INSERT OR REPLACE INTO drive_missing (id, kind, path, disk_id, row_json, missing_since) VALUES (?, ?, ?, ?, ?, ?)').bind(f.id, 'file', from, f.disk_id, JSON.stringify(f), Date.now()),
					this.#db.prepare('DELETE FROM drive_files WHERE id = ?').bind(f.id)
				]);
				continue;
			}
			const st = await lstat(this.abs(to), { bigint: true });
			const res = await this.#db
				.prepare('UPDATE drive_files SET name = ?, r2_key = ?, size_bytes = ?, disk_id = ?, disk_mtime = ? WHERE id = ? AND r2_key = ?')
				.bind(posix.basename(to), COSMO_KEY + to, Number(st.size), diskIdOf(st), Number(st.mtimeMs), f.id, f.r2_key)
				.run();
			if (!res.meta.changes) {
				// The row changed or went away while its bytes were moving in.
				if (!from) await unlink(this.abs(to)).catch(() => {});
			} else if (!from && !this.#keepBlobs) await this.#bucket.delete(f.r2_key);
		}
		await this.#sweepTrash(folders, files);
	}

	/** The folder a row belongs in: its parent's, or its own corner of the trash. */
	async #dirFor<T extends { id: string; trashed_at: number }>(
		row: T,
		parentId: string,
		byId: Map<string, FolderRow>,
		pathOf: (parent: FolderRow) => Promise<string>,
		table: string,
		column: string
	): Promise<string> {
		const parent = parentId ? byId.get(parentId) : undefined;
		if (row.trashed_at) {
			// Trashed along with its folder: it stays inside it.
			if (parent?.trashed_at) return pathOf(parent);
			const own = `${TRASH}/${row.id}`;
			await mkdir(this.abs(own), { recursive: true });
			return own;
		}
		if (!parentId) return '';
		if (parent && !parent.trashed_at) return pathOf(parent);
		// Restored, but its folder is gone or still in the trash.
		await this.#db.prepare(`UPDATE ${table} SET ${column} = '' WHERE id = ?`).bind(row.id).run();
		(row as unknown as Record<string, string>)[column] = '';
		return '';
	}

	/** Put something at dir/name, or "name (2)" and so on if that's taken. null: there was nothing to put. */
	async #claim(dir: string, name: string, put: (target: string) => Promise<unknown>): Promise<string | null> {
		for (let n = 1; n < 10_000; n++) {
			const target = dir ? `${dir}/${numbered(name, n)}` : numbered(name, n);
			try {
				await put(target);
				return target;
			} catch (err) {
				if (has(err, 'EEXIST', 'ENOTEMPTY')) continue;
				if (has(err, 'ENOENT')) return null;
				throw err;
			}
		}
		throw new Error(`No free name for ${name}`);
	}

	/** Copy an uploaded blob into the folder. On btrfs the copy shares the blob's space and is instant. */
	async #adopt(f: FileRow, dir: string, want: string): Promise<string | null> {
		const tmp = this.abs(`${INCOMING}/${randomUUID()}`);
		try {
			await copyFile(this.#bucket.blobPath(f.r2_key), tmp, constants.COPYFILE_FICLONE);
		} catch (err) {
			if (has(err, 'ENOENT')) return null;
			throw err;
		}
		try {
			// Whoever else has rights in the folder (its ACL) may edit it too.
			await chmod(tmp, 0o660);
			await utimes(tmp, new Date(), new Date(f.updated_at));
			return await this.#claim(dir, want, (target) => renameNoClobber(tmp, this.abs(target), false));
		} finally {
			await rm(tmp, { force: true });
		}
	}

	/** Drop trash corners whose item was restored or deleted for good. Only ever removes empty folders. */
	async #sweepTrash(folders: FolderRow[], files: FileRow[]) {
		const used = new Set([...folders.map((f) => f.disk_path), ...files.map((f) => pathOfKey(f.r2_key))].filter((p) => p.startsWith(`${TRASH}/`)).map((p) => p.split('/')[1]));
		const prune = async (rel: string) => {
			for (const e of await readdir(this.abs(rel), { withFileTypes: true }).catch(() => [])) if (e.isDirectory()) await prune(`${rel}/${e.name}`);
			await rmdir(this.abs(rel)).catch(() => {});
		};
		for (const id of await readdir(this.abs(TRASH)).catch(() => [])) if (!used.has(id)) await prune(`${TRASH}/${id}`);
	}

	/** Nightly: forget what has been missing for a month, and the links that pointed to it. */
	async forgetMissing(now: number): Promise<number> {
		const old = (await this.#db.prepare('SELECT id, kind FROM drive_missing WHERE missing_since < ?').bind(now - MISSING_KEEP_MS).all<{ id: string; kind: 'file' | 'folder' }>()).results;
		for (const m of old) {
			await this.#db.batch([
				...deleteKeysForTarget(this.#db, m.kind, m.id),
				this.#db.prepare('DELETE FROM drive_file_text WHERE file_id = ?').bind(m.id),
				this.#db.prepare('DELETE FROM drive_missing WHERE id = ?').bind(m.id)
			]);
		}
		return old.length;
	}
}

/** Names that came from the disk stay exactly as they are there, however odd. */
const wanted = (name: string, from: string, dir: string) => (from && posix.basename(from) === name ? name : diskName(name, !dir));

const parentOf = (p: string) => (p.includes('/') ? dirname(p) : '');

function safeJoin(root: string, rel: string): string {
	const p = posix.normalize(rel || '.');
	if (p.startsWith('/') || p === '..' || p.startsWith('../') || rel.includes('\0')) throw new Error(`Bad path in Cosmo: ${JSON.stringify(rel)}`);
	return join(root, p);
}

/** rename() replaces silently. This refuses instead, so nothing already there is ever lost. */
async function renameNoClobber(from: string, to: string, dir: boolean): Promise<void> {
	if (from === to) return;
	if (dir) {
		// An empty target folder would be replaced, so claim the name first. mkdir fails if it's taken.
		await lstat(from);
		await mkdir(to);
		try {
			await rename(from, to);
		} catch (err) {
			await rmdir(to).catch(() => {});
			throw err;
		}
		return;
	}
	try {
		// A hard link fails if the target exists, in one step.
		await link(from, to);
		await unlink(from);
	} catch (err) {
		if (!has(err, 'EPERM', 'EOPNOTSUPP', 'EXDEV', 'EMLINK')) throw err;
		if (await lstat(to).then(() => true, () => false)) throw Object.assign(new Error('taken'), { code: 'EEXIST' });
		await rename(from, to);
	}
}

/** The site's file bucket, where keys starting with `cosmo:` are files in Cosmo's folder. */
export class CosmoStore extends FileStore {
	readonly cosmoRoot: string;
	constructor(root: string, cosmoRoot: string) {
		super(root);
		this.cosmoRoot = cosmoRoot;
	}

	async #stat(key: string): Promise<{ row: ConstructorParameters<typeof StoredFile>[0]; path: string } | null> {
		const path = safeJoin(this.cosmoRoot, pathOfKey(key));
		const st = await lstat(path).catch(() => null);
		if (!st?.isFile()) return null;
		const etag = `${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}`;
		return { row: { key, size: st.size, etag, uploaded: st.mtimeMs, http_metadata: null, custom_metadata: null }, path };
	}
	override async head(key: string) {
		if (!key.startsWith(COSMO_KEY)) return super.head(key);
		const f = await this.#stat(key);
		return f && new StoredFile(f.row);
	}
	override async get(key: string, options?: { range?: Range | Headers }) {
		if (!key.startsWith(COSMO_KEY)) return super.get(key, options);
		const f = await this.#stat(key);
		return f && new StoredFileBody(f.row, f.path, FileStore.rangeOf(options?.range));
	}
	/** New contents for a file that's already there: written aside, then swapped in. */
	override async put(key: string, value: PutValue, options?: Parameters<FileStore['put']>[2]) {
		if (!key.startsWith(COSMO_KEY)) return super.put(key, value, options);
		const tmp = join(this.cosmoRoot, INCOMING, randomUUID());
		await writeValue(tmp, value);
		await rename(tmp, safeJoin(this.cosmoRoot, pathOfKey(key)));
		return new StoredFile((await this.#stat(key))!.row);
	}
	override async delete(keys: string | string[]) {
		const all = Array.isArray(keys) ? keys : [keys];
		for (const k of all) if (k.startsWith(COSMO_KEY)) await unlink(safeJoin(this.cosmoRoot, pathOfKey(k))).catch(() => {});
		await super.delete(all.filter((k) => !k.startsWith(COSMO_KEY)));
	}
}
