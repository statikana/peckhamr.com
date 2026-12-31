/**
 * The rows for Cosmo's files and folders: the only place besides tree.ts that writes them (and
 * boundaries.test.ts keeps it that way). Everything here returns statements, so a caller can put them
 * in one batch with its own.
 *
 * A new file's bytes go in the file store under `newKey` first. The next `tree.sync()` moves them into
 * Cosmo's folder.
 */
import { randomHex } from '../platform/crypto.ts';
import { forgetPlace } from './playback.ts';

export const newFileId = (now: number) => `fil_${now.toString(36)}_${randomHex(5)}`;
export const newFolderId = (now: number) => `fld_${now.toString(36)}_${randomHex(5)}`;
export const newKey = (ownerId: string, fileId: string) => `drive/${ownerId}/${fileId}`;

export interface NewFile {
	id: string;
	ownerId: string;
	folderId: string;
	name: string;
	mime: string;
	size: number;
	key: string;
	sha256?: string;
	description?: string;
	/** What brought it here. */
	from: string;
	/** When it was made, if that wasn't just now. */
	made?: number;
}

export const addFile = (db: Database, f: NewFile, now: number): Statement =>
	db
		.prepare(
			`INSERT INTO drive_files
			 (id, folder_id, owner_id, name, mime_type, size_bytes, r2_key, sha256, starred, description, source_device, trashed_at, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, ?)`
		)
		.bind(f.id, f.folderId, f.ownerId, f.name, f.mime, f.size, f.key, f.sha256 ?? '', (f.description ?? '').slice(0, 500), f.from, f.made ?? now, now);

export const addFolder = (db: Database, f: { id: string; parentId: string; ownerId: string; name: string; color?: string }, now: number): Statement =>
	db
		.prepare('INSERT INTO drive_folders (id, parent_id, owner_id, name, color, starred, trashed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)')
		.bind(f.id, f.parentId, f.ownerId, f.name, f.color ?? '', now, now);

/** The file has new contents. Text read out of the old ones no longer applies, so it goes. */
export function newContents(db: Database, id: string, c: { size: number; sha256?: string; key?: string; name?: string; mime?: string; from?: string }, now: number): Statement[] {
	const set: Array<[string, string | number | undefined]> = [
		['size_bytes', c.size],
		['sha256', c.sha256 ?? ''],
		['updated_at', now],
		['r2_key', c.key],
		['name', c.name],
		['mime_type', c.mime],
		['source_device', c.from]
	];
	const given = set.filter(([, v]) => v !== undefined) as Array<[string, string | number]>;
	return [db.prepare(`UPDATE drive_files SET ${given.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...given.map(([, v]) => v), id), forgetText(db, id)];
}

/** A change to one file or folder of the owner's: its name, place, star, or whether it's in the trash. */
export function change(db: Database, kind: 'file' | 'folder', id: string, ownerId: string, c: { name?: string; into?: string; starred?: number; trashed_at?: number; updated_at?: number }): Statement {
	const { into, ...rest } = c;
	const set = Object.entries({ ...rest, ...(into === undefined ? {} : { [kind === 'folder' ? 'parent_id' : 'folder_id']: into }) });
	return db.prepare(`UPDATE ${kind === 'folder' ? 'drive_folders' : 'drive_files'} SET ${set.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ? AND owner_id = ?`).bind(...set.map(([, v]) => v), id, ownerId);
}
/** Everything directly in a folder goes to the trash (or back out, with 0). */
export const trashInside = (db: Database, folderId: string, ownerId: string, at: number) => db.prepare('UPDATE drive_files SET trashed_at = ? WHERE folder_id = ? AND owner_id = ?').bind(at, folderId, ownerId);
/** Out of a folder that is itself in the trash, a folder comes back at the top. */
export const freeFromTrash = (db: Database, folderId: string, ownerId: string) =>
	db.prepare("UPDATE drive_folders SET parent_id = '' WHERE id = ? AND owner_id = ? AND parent_id IN (SELECT id FROM drive_folders WHERE trashed_at > 0)").bind(folderId, ownerId);

export const renameFileRow = (db: Database, id: string, name: string, now: number) => db.prepare('UPDATE drive_files SET name = ?, updated_at = ? WHERE id = ?').bind(name, now, id);
export const trashFileRow = (db: Database, id: string, now: number) => db.prepare('UPDATE drive_files SET trashed_at = ?, updated_at = ? WHERE id = ?').bind(now, now, id);
export const removeFile = (db: Database, id: string): Statement[] => [forgetText(db, id), forgetPlace(db, id), db.prepare('DELETE FROM drive_files WHERE id = ?').bind(id)];

/** The folder goes for good. What's still in it, restored on its own, moves to the top. */
export const removeFolder = (db: Database, id: string): Statement[] => [
	db.prepare("UPDATE drive_files SET folder_id = '' WHERE folder_id = ?").bind(id),
	db.prepare("UPDATE drive_folders SET parent_id = '' WHERE parent_id = ?").bind(id),
	db.prepare('DELETE FROM drive_folders WHERE id = ?').bind(id)
];

const forgetText = (db: Database, id: string) => db.prepare('DELETE FROM drive_file_text WHERE file_id = ?').bind(id);

/** Words read out of a file (`source`: ocr, transcript, or none), which make it searchable. */
export const keepFileText = (db: Database, t: { id: string; ownerId: string; source: string; text: string; cues: string }, now: number): Statement =>
	db
		.prepare(
			`INSERT INTO drive_file_text (file_id, owner_id, source, text, cues, updated_at)
			 SELECT id, owner_id, ?, ?, ?, ? FROM drive_files WHERE id = ? AND owner_id = ?
			 ON CONFLICT(file_id) DO UPDATE SET source = excluded.source, text = excluded.text, cues = excluded.cues, updated_at = excluded.updated_at`
		)
		.bind(t.source, t.text, t.cues, now, t.id, t.ownerId);

/** The top folder with this name, made if it isn't there. */
export async function folderNamed(db: Database, ownerId: string, name: string, now: number): Promise<string> {
	const there = await db.prepare("SELECT id FROM drive_folders WHERE owner_id = ? AND parent_id = '' AND LOWER(name) = LOWER(?) AND trashed_at = 0 LIMIT 1").bind(ownerId, name).first<{ id: string }>();
	if (there) return there.id;
	const id = newFolderId(now);
	await addFolder(db, { id, parentId: '', ownerId, name, color: '' }, now).run();
	return id;
}
