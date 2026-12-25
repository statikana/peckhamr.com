/** New folders, renaming, moving, stars and the trash. All but `star` run inside tree.change(). */
import { OWNER_NAME } from '../../auth/owner.ts';
import { randomHex } from '../../platform/crypto.ts';
import { note } from '../../status/activity.ts';
import { keepDuplicates } from '../duplicates.ts';
import { deleteKeysForTarget } from '../keys.ts';
import { services } from '../../platform/services.ts';
import { cleanName, isFolder, no, ok, type Action, type Call } from './call.ts';

const newFolderId = (now: number) => `fld_${now.toString(36)}_${randomHex(4)}`;
const table = (body: Call['body']) => (isFolder(body) ? 'drive_folders' : 'drive_files');

/** The folder and everything below it. UNION (not UNION ALL) stops at a loop. */
async function withSubfolders(db: Database, ownerId: string, id: string): Promise<string[]> {
	const res = await db
		.prepare(
			`WITH RECURSIVE t(id) AS (
			   SELECT ?1 UNION SELECT f.id FROM drive_folders f JOIN t ON f.parent_id = t.id WHERE f.owner_id = ?2
			 ) SELECT id FROM t`
		)
		.bind(id, ownerId)
		.all<{ id: string }>();
	return res.results.map((r) => r.id);
}

async function insertFolder(db: Database, ownerId: string, name: string, parentId: string, color: string, now: number): Promise<string> {
	const id = newFolderId(now);
	await db
		.prepare('INSERT INTO drive_folders (id, parent_id, owner_id, name, color, starred, trashed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)')
		.bind(id, parentId, ownerId, name, color, now, now)
		.run();
	return id;
}

/** The top folder with this name, made if it isn't there. */
export async function folderNamed(db: Database, ownerId: string, name: string, now: number): Promise<string> {
	const there = await db.prepare("SELECT id FROM drive_folders WHERE owner_id = ? AND parent_id = '' AND LOWER(name) = LOWER(?) AND trashed_at = 0 LIMIT 1").bind(ownerId, name).first<{ id: string }>();
	return there?.id ?? (await insertFolder(db, ownerId, name, '', '', now));
}

export const createFolder: Action = async ({ db, ownerId, now, body }) => {
	const name = cleanName(String(body.name || ''), 'New Folder');
	const parent_id = String(body.parent_id || '').trim();
	const color = String(body.color || '').slice(0, 20);
	const id = await insertFolder(db, ownerId, name, parent_id, color, now);
	return ok({ folder: { id, parent_id, name, color, starred: 0, created_at: now, updated_at: now } });
};

export const rename: Action = async ({ db, ownerId, now, body }) => {
	const name = cleanName(String(body.name || ''));
	await db.prepare(`UPDATE ${table(body)} SET name = ?, updated_at = ? WHERE id = ? AND owner_id = ?`).bind(name, now, body.id, ownerId).run();
	return ok({ id: body.id, name });
};

export const move: Action = async ({ db, ownerId, now, body }) => {
	const to = String(body.target_folder_id ?? '').trim();
	if (isFolder(body) && to && (await withSubfolders(db, ownerId, body.id)).includes(to)) return no('Cannot move a folder into itself or its subfolder');
	await db.prepare(`UPDATE ${table(body)} SET ${isFolder(body) ? 'parent_id' : 'folder_id'} = ?, updated_at = ? WHERE id = ? AND owner_id = ?`).bind(to, now, body.id, ownerId).run();
	return ok({ id: body.id, target_folder_id: to });
};

export const star: Action = async ({ db, ownerId, now, body }) => {
	const starred = body.starred ? 1 : 0;
	await db.prepare(`UPDATE ${table(body)} SET starred = ?, updated_at = ? WHERE id = ? AND owner_id = ?`).bind(starred, now, body.id, ownerId).run();
	return ok({ id: body.id, starred });
};

/** Sets trashed_at on a file, or on a folder and all it holds. */
async function setTrashed(db: Database, ownerId: string, body: Call['body'], at: number, first: Statement[] = []) {
	if (!isFolder(body)) return void (await db.prepare('UPDATE drive_files SET trashed_at = ? WHERE id = ? AND owner_id = ?').bind(at, body.id, ownerId).run());
	const all = await withSubfolders(db, ownerId, body.id);
	await db.batch([
		...first,
		...all.flatMap((id) => [
			db.prepare('UPDATE drive_folders SET trashed_at = ? WHERE id = ? AND owner_id = ?').bind(at, id, ownerId),
			db.prepare('UPDATE drive_files SET trashed_at = ? WHERE folder_id = ? AND owner_id = ?').bind(at, id, ownerId)
		])
	]);
}

export const trash: Action = async ({ db, ownerId, now, body }) => {
	await setTrashed(db, ownerId, body, now);
	return ok({ id: body.id, trashed_at: now });
};

export const restore: Action = async ({ db, ownerId, body }) => {
	// Out of a folder that is itself in the trash, it comes back at the top.
	const toTop = db.prepare("UPDATE drive_folders SET parent_id = '' WHERE id = ? AND owner_id = ? AND parent_id IN (SELECT id FROM drive_folders WHERE trashed_at > 0)").bind(body.id, ownerId);
	await setTrashed(db, ownerId, body, 0, [toTop]);
	return ok({ id: body.id });
};

/** Removes the bytes and the links of files. Their rows go with what follows. */
async function deleteFiles({ db, files }: Call, rows: Array<{ id: string; r2_key: string }>) {
	for (const f of rows) {
		if (f.r2_key) await files.delete(f.r2_key).catch(() => {});
		await db.batch(deleteKeysForTarget(db, 'file', f.id));
	}
}
const forgetOrphanText = (db: Database, ownerId: string) =>
	db.prepare('DELETE FROM drive_file_text WHERE owner_id = ? AND file_id NOT IN (SELECT id FROM drive_files WHERE owner_id = ?)').bind(ownerId, ownerId);

/** Copies of this file are meant to be: don't suggest them again. */
export const keepCopies: Action = async ({ db, now, body }) => ok({ kept: await keepDuplicates(db, services().index, String(body.id || ''), now) });

export const deleteForever: Action = async (call) => {
	const { db, ownerId, body } = call;
	const where = isFolder(body) ? 'folder_id' : 'id';
	const gone = await db.prepare(`SELECT name FROM ${isFolder(body) ? 'drive_folders' : 'drive_files'} WHERE id = ? AND owner_id = ?`).bind(String(body.id), ownerId).first<{ name: string }>();
	for (const id of isFolder(body) ? await withSubfolders(db, ownerId, body.id) : [String(body.id)]) {
		const rows = await db.prepare(`SELECT id, r2_key FROM drive_files WHERE ${where} = ? AND owner_id = ?`).bind(id, ownerId).all<{ id: string; r2_key: string }>();
		await deleteFiles(call, rows.results);
		await db.batch([
			db.prepare(`DELETE FROM drive_files WHERE ${where} = ? AND owner_id = ?`).bind(id, ownerId),
			...(isFolder(body) ? [...deleteKeysForTarget(db, 'folder', id), db.prepare('DELETE FROM drive_folders WHERE id = ? AND owner_id = ?').bind(id, ownerId)] : []),
			forgetOrphanText(db, ownerId)
		]);
	}
	if (gone) note('deleted', OWNER_NAME, gone.name);
	return ok({ deleted: body.id });
};

export const emptyTrash: Action = async (call) => {
	const { db, ownerId } = call;
	const rows = await db.prepare('SELECT id, r2_key FROM drive_files WHERE owner_id = ? AND trashed_at > 0').bind(ownerId).all<{ id: string; r2_key: string }>();
	await deleteFiles(call, rows.results);
	await db.batch([
		db.prepare('DELETE FROM drive_files WHERE owner_id = ? AND trashed_at > 0').bind(ownerId),
		db.prepare("DELETE FROM drive_keys WHERE owner_id = ? AND target_type = 'folder' AND target_id IN (SELECT id FROM drive_folders WHERE owner_id = ? AND trashed_at > 0)").bind(ownerId, ownerId),
		db.prepare('DELETE FROM drive_folders WHERE owner_id = ? AND trashed_at > 0').bind(ownerId),
		forgetOrphanText(db, ownerId)
	]);
	if (rows.results.length) note('deleted', OWNER_NAME, `the trash (${rows.results.length} files)`);
	return ok({ emptied: rows.results.length });
};
