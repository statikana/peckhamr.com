import { addFile, type FolderContents } from '../../cosmo/folderSummary.ts';

/**
 * Direct contents of each folder: live files by kind, plus live subfolders (each one item).
 * Not recursive. Two queries whatever the number of folders.
 */
export async function folderContents(db: Database, ownerId: string, folderIds: string[]): Promise<Map<string, FolderContents>> {
	const out = new Map<string, FolderContents>();
	if (!folderIds.length) return out;
	for (const id of folderIds) out.set(id, { folders: 0, kinds: {} });
	const ids = JSON.stringify(folderIds);
	const [files, subs] = await Promise.all([
		db
			.prepare(
				`SELECT folder_id, mime_type, name FROM drive_files
				 WHERE owner_id = ? AND trashed_at = 0 AND folder_id IN (SELECT value FROM json_each(?))`
			)
			.bind(ownerId, ids)
			.all<{ folder_id: string; mime_type: string; name: string }>(),
		db
			.prepare(
				`SELECT parent_id, COUNT(*) AS n FROM drive_folders
				 WHERE owner_id = ? AND trashed_at = 0 AND parent_id IN (SELECT value FROM json_each(?))
				 GROUP BY parent_id`
			)
			.bind(ownerId, ids)
			.all<{ parent_id: string; n: number }>()
	]);
	for (const f of files.results || []) {
		const c = out.get(f.folder_id);
		if (c) addFile(c, f.mime_type, f.name);
	}
	for (const s of subs.results || []) {
		const c = out.get(s.parent_id);
		if (c) c.folders = Number(s.n);
	}
	return out;
}
