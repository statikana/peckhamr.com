/** Files and folders from Cosmo as one zip, read straight from its folder. */
import { lstat, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { COSMO_KEY, numbered, type CosmoTree } from './node/cosmoTree.ts';
import type { ZipItem } from './node/zipStream.ts';

export async function* cosmoZip(db: D1Database, tree: CosmoTree, ids: string[]): AsyncGenerator<ZipItem> {
	const used = new Set<string>();
	async function* add(full: string, name: string): AsyncGenerator<ZipItem> {
		const st = await lstat(full).catch(() => null);
		if (st?.isFile()) yield { name, mtime: st.mtimeMs, file: { path: full, size: st.size } };
		if (!st?.isDirectory()) return;
		yield { name: `${name}/`, mtime: st.mtimeMs };
		for (const n of (await readdir(full)).sort()) yield* add(join(full, n), `${name}/${n}`);
	}
	for (const id of ids) {
		const row = id.startsWith('fld_')
			? await db.prepare('SELECT disk_path AS p FROM drive_folders WHERE id = ? AND owner_id = ? AND trashed_at = 0').bind(id, tree.ownerId).first<{ p: string }>()
			: await db.prepare('SELECT r2_key AS p FROM drive_files WHERE id = ? AND owner_id = ? AND trashed_at = 0').bind(id, tree.ownerId).first<{ p: string }>();
		const rel = row?.p.startsWith(COSMO_KEY) ? row.p.slice(COSMO_KEY.length) : (row?.p ?? '');
		if (!rel) continue;
		// Search results can hold two files with one name.
		let name = basename(rel);
		for (let i = 2; used.has(name); i++) name = numbered(basename(rel), i);
		used.add(name);
		yield* add(tree.abs(rel), name);
	}
}
