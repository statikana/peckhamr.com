/** Single files: open, find, download together, and the text read out of them. */
import { Readable } from 'node:stream';
import { cosmoZip } from '../zip.ts';
import { zipStream } from '../../platform/zipStream.ts';
import { disposition } from '../../platform/http.ts';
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

/** What's said in a recording: its lines with their seconds, if they're known, and the whole text. */
export const transcript: Action = async ({ db, ownerId, url }) => {
	const row = await db
		.prepare("SELECT t.text, t.cues FROM drive_file_text t JOIN drive_files f ON f.id = t.file_id WHERE f.id = ? AND f.owner_id = ? AND t.source = 'transcript'")
		.bind((url.searchParams.get('id') || '').trim(), ownerId)
		.first<{ text: string; cues: string }>();
	return ok({ cues: row?.cues ? JSON.parse(row.cues) : [], text: row?.text ?? '' });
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
