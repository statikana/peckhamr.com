/** What Cosmo shows: a folder, Recent, Starred, the trash, or a search. */
import { readClipboard } from '../clipboard.ts';
import { findDuplicates, twinsOf } from '../duplicates.ts';
import { viewKeysByTarget } from '../keys.ts';
import { keptPlaces } from '../playback.ts';
import { cosmoRoom } from '../room.ts';
import { folderContents } from '../folderContents.ts';
import { services } from '../../platform/services.ts';
import { searchFiles } from '../../search/files.ts';
import { ok, type Call } from './call.ts';

type Row = Record<string, unknown>;
interface Listing {
	folders: Row[];
	files: Row[];
}

const ORDER: Record<string, string> = { name: 'LOWER(f.name) ASC', size: 'f.size_bytes DESC, f.updated_at DESC', updated: 'f.updated_at DESC' };

async function breadcrumbs(db: Database, ownerId: string, folderId: string) {
	const crumbs: Array<{ id: string; name: string }> = [];
	const seen = new Set<string>();
	for (let cur = folderId; cur && !seen.has(cur) && crumbs.length < 16; ) {
		seen.add(cur);
		const row = await db.prepare('SELECT id, parent_id, name FROM drive_folders WHERE id = ? AND owner_id = ?').bind(cur, ownerId).first<{ id: string; parent_id: string; name: string }>();
		if (!row) break;
		crumbs.unshift({ id: row.id, name: row.name });
		cur = row.parent_id;
	}
	return crumbs;
}

/** Names first, then what's in the files, best first: every file the rig has read, at its page or minute. */
async function search({ db, ownerId }: Call, q: string, order: string): Promise<Listing> {
	const words = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 12).map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`);
	const all = (column: string) => words.map(() => `LOWER(${column}) LIKE ? ESCAPE '\\'`).join(' AND ');
	const [folders, named, said] = await Promise.all([
		db.prepare(`SELECT * FROM drive_folders WHERE owner_id = ? AND trashed_at = 0 AND ${all('name')} ORDER BY LOWER(name) ASC LIMIT 60`).bind(ownerId, ...words).all<Row>(),
		db.prepare(`SELECT f.* FROM drive_files f WHERE f.owner_id = ? AND f.trashed_at = 0 AND ((${all('f.name')}) OR (${all('f.description')})) ORDER BY ${order} LIMIT 120`).bind(ownerId, ...words, ...words).all<Row>(),
		searchFiles(services().index, q)
	]);
	const at = new Map(said.map((h) => [h.id, h]));
	const names = new Set(named.results.map((f) => String(f.id)));
	const rest = said.filter((h) => !names.has(h.id)).map((h) => h.id);
	const inThem = rest.length ? (await db.prepare(`SELECT * FROM drive_files WHERE owner_id = ? AND trashed_at = 0 AND id IN (${rest.map(() => '?').join(', ')})`).bind(ownerId, ...rest).all<Row>()).results : [];
	const files = [...named.results, ...inThem.sort((a, b) => rest.indexOf(String(a.id)) - rest.indexOf(String(b.id)))];
	return {
		folders: folders.results,
		files: files.map((f) => {
			const hit = at.get(String(f.id));
			return hit ? { ...f, match_snippet: hit.snippet, match_place: hit.place, match_at: hit.at } : f;
		})
	};
}

async function view({ db, ownerId }: Call, name: string, folderId: string, order: string): Promise<Listing> {
	const folders = async (where: string, by: string, ...args: unknown[]) =>
		(await db.prepare(`SELECT * FROM drive_folders WHERE owner_id = ? AND ${where} ORDER BY ${by}`).bind(ownerId, ...args).all<Row>()).results;
	const files = async (where: string, by: string, ...args: unknown[]) =>
		(await db.prepare(`SELECT f.* FROM drive_files f WHERE f.owner_id = ? AND ${where} ORDER BY ${by}`).bind(ownerId, ...args).all<Row>()).results;

	if (name === 'recent') return { folders: [], files: await files('f.trashed_at = 0', 'f.updated_at DESC LIMIT 80') };
	if (name === 'starred') return { folders: await folders('trashed_at = 0 AND starred = 1', 'LOWER(name) ASC'), files: await files('f.trashed_at = 0 AND f.starred = 1', order) };
	if (name === 'trash') return { folders: await folders('trashed_at > 0', 'trashed_at DESC'), files: await files('f.trashed_at > 0', 'f.trashed_at DESC') };
	return {
		folders: await folders('parent_id = ? AND trashed_at = 0', 'LOWER(name) ASC', folderId),
		files: await files('f.folder_id = ? AND f.trashed_at = 0', order, folderId)
	};
}

export async function list(call: Call): Promise<Response> {
	const { db, files: store, tree, ownerId, now, url } = call;
	const name = url.searchParams.get('view') || 'drive';
	const folderId = (url.searchParams.get('folder_id') || '').trim();
	const q = (url.searchParams.get('q') || '').trim();
	const order = ORDER[url.searchParams.get('sort') || 'updated'] ?? ORDER.updated;
	await tree.sync({ folderId });

	const { folders, files } = q ? await search(call, q, order) : await view(call, name, folderId, order);
	const inFolder = !q && folderId && !['recent', 'starred', 'trash'].includes(name);

	const [crumbs, allFolders, shares, used, trashed, clipboard, contents, room, same, places] = await Promise.all([
		inFolder ? breadcrumbs(db, ownerId, folderId) : [],
		db.prepare('SELECT id, parent_id, name, color FROM drive_folders WHERE owner_id = ? AND trashed_at = 0 ORDER BY LOWER(name) ASC').bind(ownerId).all<Row>(),
		viewKeysByTarget(db, ownerId, now),
		db.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS bytes, COUNT(*) AS files FROM drive_files WHERE owner_id = ? AND trashed_at = 0').bind(ownerId).first<{ bytes: number; files: number }>(),
		db.prepare('SELECT COUNT(*) AS files FROM drive_files WHERE owner_id = ? AND trashed_at > 0').bind(ownerId).first<{ files: number }>(),
		readClipboard(db),
		// What each folder holds (direct children; subfolders count as items). Not for the trash view.
		name === 'trash' ? new Map() : folderContents(db, ownerId, folders.map((f) => String(f.id))),
		cosmoRoom(store),
		name === 'trash' ? [] : findDuplicates(db, services().index),
		keptPlaces(db)
	]);

	return ok({
		now,
		view: name,
		folder_id: folderId,
		breadcrumbs: crumbs,
		// The share link of the folder being viewed, for the toolbar's Share button.
		folder_share_token: folderId ? shares.get(`folder:${folderId}`) || '' : '',
		folders: folders.map((f) => ({ ...f, share_token: shares.get(`folder:${f.id}`) || '', contents: contents.get(String(f.id)) || null })),
		files: files.map((f) => ({ ...f, share_token: shares.get(`file:${f.id}`) || '', place: places.get(String(f.id)) })),
		/** Files shown here that are somewhere else too: id -> where. */
		same: twinsOf(same, files.map((f) => String(f.id))),
		all_folders: allFolders.results,
		storage: {
			used_bytes: Number(used?.bytes || 0),
			file_count: Number(used?.files || 0),
			folder_count: allFolders.results.length,
			trash_count: Number(trashed?.files || 0),
			quota_bytes: Number(used?.bytes || 0) + room // what the drive can grow to
		},
		clipboard
	});
}
