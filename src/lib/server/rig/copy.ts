/** Copy files and folders from the rig's disks into Cosmo, reporting progress as it goes. */
import { mimeOf } from '../../cosmo/rig/fileTypes.ts';
import { randomHex } from '../platform/crypto.ts';
import { cosmoRoom } from '../cosmo/room.ts';
import type { RigEntry } from './fs.ts';

export const MAX_COPY_FILES = 5_000;

export interface RigSource {
	info(path: string): Promise<{ real: string; entry: RigEntry }>;
	list(path: string): Promise<{ entries: RigEntry[]; truncated: boolean }>;
	/** The file's bytes; throws if it can't be opened. */
	open(path: string): Promise<ReadableStream>;
}

export type CopyLine =
	| { total: number; bytes: number }
	| { copied: number; bytes: number; name: string }
	| { done: true; copied: number; bytes: number; skipped: string[] }
	| { error: string };

interface Node {
	path: string;
	name: string;
	size: number;
	children?: Node[];
}

const clean = (name: string) => name.replace(/[\0-\x1f/\\]/g, '_').trim().slice(0, 180) || 'untitled';

/** "a.txt" -> "a (2).txt" when the folder already has one. */
export function freeName(name: string, taken: Set<string>): string {
	const dot = name.lastIndexOf('.');
	const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
	let out = name;
	for (let i = 2; taken.has(out.toLowerCase()); i++) out = `${stem} (${i})${ext}`;
	taken.add(out.toLowerCase());
	return out;
}

export async function* copyToCosmo(
	db: Database,
	bucket: FileStore,
	ownerId: string,
	rig: RigSource,
	paths: string[],
	folderId: string,
	/** Moves what has been copied into Cosmo's folder. */
	settle: () => Promise<void> = async () => {},
	/** What to call a single file here, if not what it's called there. */
	named = ''
): AsyncGenerator<CopyLine> {
	if (folderId) {
		const ok = await db.prepare('SELECT 1 AS ok FROM drive_folders WHERE id = ? AND owner_id = ? AND trashed_at = 0').bind(folderId, ownerId).first();
		if (!ok) return yield { error: 'That Cosmo folder doesn’t exist any more' };
	}

	// Look at everything first, so a copy that can't fit doesn't start.
	const skipped: string[] = [];
	let files = 0;
	let bytes = 0;
	const tooMany = () => files > MAX_COPY_FILES;
	async function plan(path: string, e: RigEntry): Promise<Node | null> {
		// Links are only followed when picked directly (info() already did that).
		if (e.locked || (e.type !== 'dir' && e.type !== 'file')) {
			skipped.push(path);
			return null;
		}
		const node: Node = { path, name: clean(e.name), size: e.size };
		if (e.type === 'file') {
			files++;
			bytes += e.size;
			return node;
		}
		node.children = [];
		const found = await rig.list(path).catch(() => null);
		if (!found) {
			skipped.push(path);
			return node;
		}
		for (const c of found.entries) {
			if (tooMany()) break;
			const n = await plan(`${path === '/' ? '' : path}/${c.name}`, c);
			if (n) node.children.push(n);
		}
		return node;
	}
	const roots: Node[] = [];
	for (const p of paths) {
		const { real, entry } = await rig.info(p);
		const n = await plan(real, entry);
		if (n) roots.push(named && paths.length === 1 ? { ...n, name: clean(named) } : n);
	}
	if (tooMany()) return yield { error: `That’s more than ${MAX_COPY_FILES.toLocaleString('en-US')} files. Download it as a zip, or pick a smaller folder` };
	if (bytes > (await cosmoRoom(bucket))) return yield { error: 'Cosmo’s disk doesn’t have room for that' };
	yield { total: files, bytes };

	let copied = 0;
	let copiedBytes = 0;
	async function* put(node: Node, into: string, taken: Set<string>): AsyncGenerator<CopyLine> {
		const now = Date.now();
		const name = freeName(node.name, taken);
		if (node.children) {
			const id = `fld_${now.toString(36)}_${randomHex(5)}`;
			await db
				.prepare(
					`INSERT INTO drive_folders (id, parent_id, owner_id, name, color, starred, trashed_at, created_at, updated_at)
					 VALUES (?, ?, ?, ?, '', 0, 0, ?, ?)`
				)
				.bind(id, into, ownerId, name, now, now)
				.run();
			const inside = new Set<string>();
			for (const c of node.children) yield* put(c, id, inside);
			return;
		}
		const id = `fil_${now.toString(36)}_${randomHex(5)}`;
		const key = `drive/${ownerId}/${id}`;
		const mime = mimeOf(node.name);
		let size: number;
		try {
			size = (await bucket.put(key, await rig.open(node.path))).size;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === 'ENOSPC') throw err;
			skipped.push(node.path);
			return;
		}
		await db
			.prepare(
				`INSERT INTO drive_files
				 (id, folder_id, owner_id, name, mime_type, size_bytes, r2_key, sha256, starred, description, source_device, trashed_at, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, '', 0, ?, 'rig', 0, ?, ?)`
			)
			.bind(id, into, ownerId, name, mime, size, key, `Copied from ${node.path}`.slice(0, 500), now, now)
			.run();
		copied++;
		copiedBytes += size;
		yield { copied, bytes: copiedBytes, name };
	}

	const here = await db
		.prepare(
			`SELECT name FROM drive_files WHERE owner_id = ? AND folder_id = ? AND trashed_at = 0
			 UNION ALL SELECT name FROM drive_folders WHERE owner_id = ? AND parent_id = ? AND trashed_at = 0`
		)
		.bind(ownerId, folderId, ownerId, folderId)
		.all<{ name: string }>();
	const taken = new Set(here.results.map((r) => r.name.toLowerCase()));
	try {
		for (const r of roots) yield* put(r, folderId, taken);
	} finally {
		// Also when the visitor stops it partway.
		await settle();
	}
	yield { done: true, copied, bytes: copiedBytes, skipped: skipped.slice(0, 100) };
}
