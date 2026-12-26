/** What's in the trash goes for good after TRASH_RETENTION_MS (nightly, server/site/maintenance.ts). */
import { deleteKeysForTarget } from './keys.ts';
import { removeFile, removeFolder } from './rows.ts';

export const TRASH_RETENTION_MS = 30 * 24 * 3600 * 1000;

/**
 * Permanently deletes files and folders trashed more than TRASH_RETENTION_MS ago, with their
 * share links and search text. Anything still live inside a purged folder (restored on its own)
 * moves to the top of My Drive so it never points at a missing folder.
 */
export async function purgeTrash(db: Database, bucket: Pick<FileStore, 'delete'>, now: number, batch = 200): Promise<{ files: number; folders: number }> {
	const cutoff = now - TRASH_RETENTION_MS;
	let files = 0;
	for (;;) {
		const res = await db
			.prepare('SELECT id, r2_key FROM drive_files WHERE trashed_at > 0 AND trashed_at < ? LIMIT ?')
			.bind(cutoff, batch)
			.all<{ id: string; r2_key: string }>();
		const rows = res.results || [];
		if (!rows.length) break;
		const keys = rows.map((r) => r.r2_key).filter(Boolean);
		if (keys.length) await bucket.delete(keys);
		await db.batch(
			rows.flatMap((r) => [
				...deleteKeysForTarget(db, 'file', r.id),
				...removeFile(db, r.id)
			])
		);
		files += rows.length;
		if (rows.length < batch) break;
	}

	const folderRes = await db
		.prepare('SELECT id FROM drive_folders WHERE trashed_at > 0 AND trashed_at < ?')
		.bind(cutoff)
		.all<{ id: string }>();
	const folderIds = (folderRes.results || []).map((r) => r.id);
	for (let i = 0; i < folderIds.length; i += 50) {
		await db.batch(
			folderIds.slice(i, i + 50).flatMap((id) => [
				...deleteKeysForTarget(db, 'folder', id),
				...removeFolder(db, id)
			])
		);
	}
	return { files, folders: folderIds.length };
}
