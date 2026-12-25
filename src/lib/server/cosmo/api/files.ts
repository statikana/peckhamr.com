/** Single files: open, find, download together, and the text read out of them. */
import { Readable } from 'node:stream';
import { cosmoZip } from '../zip.ts';
import { zipStream } from '../../platform/zipStream.ts';
import { disposition } from '../../rig/files.ts';
import { streamFile } from '../../platform/streamFile.ts';
import { no, ok, type Action } from './call.ts';

export const download: Action = async ({ db, files, tree, ownerId, url, request }) => {
	const id = (url.searchParams.get('id') || '').trim();
	const find = () => db.prepare('SELECT name, mime_type, r2_key FROM drive_files WHERE id = ? AND owner_id = ?').bind(id, ownerId).first<{ name: string; mime_type: string; r2_key: string }>();
	let file = await find();
	// Moved or renamed on disk since the last look.
	if (file && !(await files.head(file.r2_key))) {
		await tree.sync();
		file = await find();
	}
	if (!file) return no('File not found', 404);
	return await streamFile(files, file.r2_key, file.name, file.mime_type, request, url.searchParams.get('download') === '1');
};

/** Which folder a file is in, for an address that names only the file. */
export const locate: Action = async ({ db, ownerId, url }) => {
	const row = await db.prepare('SELECT folder_id, name FROM drive_files WHERE id = ? AND owner_id = ? AND trashed_at = 0').bind((url.searchParams.get('id') || '').trim(), ownerId).first<{ folder_id: string; name: string }>();
	return row ? ok({ ...row }) : no('That file isn’t in Cosmo any more', 404);
};

/** Several files, or whole folders: ?action=zip&id=...&id=... */
export const zip: Action = async ({ db, tree, ownerId, url }) => {
	const ids = url.searchParams.getAll('id').filter(Boolean);
	if (!ids.length) return no('Pick something to download');
	await tree.sync();
	const only = ids.length === 1 && ids[0].startsWith('fld_') ? await db.prepare('SELECT name FROM drive_folders WHERE id = ? AND owner_id = ?').bind(ids[0], ownerId).first<{ name: string }>() : null;
	const body = Readable.toWeb(Readable.from(zipStream(cosmoZip(db, tree, ids)), { objectMode: false })) as unknown as ReadableStream;
	return new Response(body, {
		headers: { 'Content-Type': 'application/zip', 'Content-Disposition': disposition('attachment', `${only?.name ?? 'Cosmo files'}.zip`), 'Cache-Control': 'private, no-store' }
	});
};

/** Files whose text hasn't been read yet; the browser decides which ones it can. */
export const unindexed: Action = async ({ db, ownerId }) => {
	const res = await db
		.prepare(
			`SELECT f.id, f.name, f.mime_type, f.size_bytes, f.folder_id
			 FROM drive_files f LEFT JOIN drive_file_text t ON t.file_id = f.id
			 WHERE f.owner_id = ? AND f.trashed_at = 0 AND t.file_id IS NULL
			 ORDER BY f.updated_at DESC LIMIT 2000`
		)
		.bind(ownerId)
		.all();
	return ok({ files: res.results });
};

export const setFileText: Action = async ({ db, ownerId, now, body }) => {
	const id = String(body.id || '').trim();
	const source = ['ocr', 'pdf', 'transcript'].includes(body.source) ? String(body.source) : 'none';
	// A long lecture's transcript is about 100,000 characters.
	const text = String(body.text ?? '').slice(0, 400_000);
	if (!(await db.prepare('SELECT id FROM drive_files WHERE id = ? AND owner_id = ?').bind(id, ownerId).first())) return no('File not found', 404);
	await db
		.prepare(
			`INSERT INTO drive_file_text (file_id, owner_id, source, text, updated_at) VALUES (?, ?, ?, ?, ?)
			 ON CONFLICT(file_id) DO UPDATE SET source = excluded.source, text = excluded.text, updated_at = excluded.updated_at`
		)
		.bind(id, ownerId, text.trim() ? source : 'none', text, now)
		.run();
	return ok({ id, chars: text.length });
};
