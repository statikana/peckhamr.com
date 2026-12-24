/**
 * The class notes, public and read-only. They come from the vault on the rig: notesIndex.ts keeps
 * this database in step and decides what is public.
 *   GET ?action=tree                  every note, without its text
 *   GET ?action=note&path=            one note
 *   GET ?action=search&q=[&course=]   the best sections
 *   GET ?action=asset&path=           an image a note shows
 * Owner only: ?action=uploads (photos of pages, and the courses) and ?action=upload&id=[&part=scan].
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { RequestHandler } from '@sveltejs/kit';
import { normalizeNotePath } from '../../../lib/notes/organization.ts';
import { requireOwner, resolveAuth } from '../../../lib/server/auth.ts';
import { API_CORS_HEADERS, getCosmoTree, getDriveBucket, getDriveDb, getEnvVar, getNotesDb } from '../../../lib/server/cf.ts';
import { KeyError } from '../../../lib/server/driveKeys.ts';
import { COSMO_KEY } from '../../../lib/server/node/cosmoTree.ts';
import { addPhoto, deleteUpload, fileUpload, listUploads, noteCourses, queueLecture } from '../../../lib/server/noteJobs.ts';
import { askNotes } from '../../../lib/server/notesAsk.ts';
import { searchNotes } from '../../../lib/server/notesSearch.ts';
import { getNotesIndex } from '../../../lib/server/platform.ts';
import { disposition } from '../../../lib/server/rigFiles.ts';

export const trailingSlash = 'ignore';

function jsonResponse(data: unknown, status = 200, cacheControl = 'no-store'): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'Content-Type': 'application/json', 'Cache-Control': cacheControl, ...API_CORS_HEADERS }
	});
}

const tagsOf = (json: unknown): string[] => {
	try {
		return JSON.parse(String(json || '[]')) as string[];
	} catch {
		return [];
	}
};

export const OPTIONS: RequestHandler = async () => new Response(null, { status: 204, headers: API_CORS_HEADERS });

export const GET: RequestHandler = async ({ url, request, platform }) => {
	const db = getNotesDb(platform);
	if (!db) return jsonResponse({ ok: false, error: 'NOTES_DB binding not available' }, 500);
	const action = url.searchParams.get('action') || 'tree';

	if (action === 'tree') {
		const [rows, auth] = await Promise.all([
			db.prepare('SELECT path, course, title, sha256, size_bytes, updated_at, doc_date, tags_json FROM notes ORDER BY course, path').all<Record<string, unknown>>(),
			resolveAuth(request, platform).catch(() => null)
		]);
		return jsonResponse({
			ok: true,
			is_owner: !!auth?.isOwner,
			notes: rows.results.map(({ tags_json, ...n }) => ({ ...n, tags: tagsOf(tags_json) }))
		});
	}

	if (action === 'note') {
		const path = normalizeNotePath(url.searchParams.get('path') || '');
		const note = path && (await db.prepare('SELECT path, course, title, content, sha256, size_bytes, updated_at, doc_date, tags_json FROM notes WHERE path = ?').bind(path).first<Record<string, unknown>>());
		if (!note) return jsonResponse({ ok: false, error: 'Note not found' }, 404);
		const { tags_json, ...n } = note;
		return jsonResponse({ ok: true, note: { ...n, tags: tagsOf(tags_json) } });
	}

	if (action === 'search') {
		const course = (url.searchParams.get('course') || '').trim().toLowerCase();
		return jsonResponse({ ok: true, hits: await searchNotes(db, url.searchParams.get('q') || '', { course: course === 'all' ? '' : course, limit: 20 }) });
	}

	if (action === 'asset') {
		// Only files that published notes show are in the table (notesIndex.ts).
		const path = (url.searchParams.get('path') || '').replace(/^\/+/, '').replace(/^classes\//, '');
		const row = await db.prepare('SELECT mime_type, sha256 FROM note_assets WHERE path = ?').bind(path).first<{ mime_type: string; sha256: string }>();
		const file = row && (await getNotesIndex()?.open(path));
		const st = file && (await stat(file).catch(() => null));
		if (!row || !file || !st) return jsonResponse({ ok: false, error: 'File not found' }, 404);
		const headers = {
			'Content-Type': row.mime_type,
			'Cache-Control': 'public, max-age=3600',
			ETag: `"${row.sha256}"`,
			'X-Content-Type-Options': 'nosniff',
			// An SVG opened by itself must not run as a page of this site.
			...(row.mime_type === 'application/pdf' ? {} : { 'Content-Security-Policy': 'sandbox' }),
			...API_CORS_HEADERS
		};
		if (request.headers.get('if-none-match') === headers.ETag) return new Response(null, { status: 304, headers });
		return new Response(Readable.toWeb(createReadStream(file)) as unknown as ReadableStream, { headers: { ...headers, 'Content-Length': String(st.size) } });
	}

	const guard = await requireOwner(request, platform);
	if (!guard.ok) return guard.response;
	if (action === 'uploads') {
		return jsonResponse({ ok: true, uploads: await listUploads(db), courses: (await noteCourses(db)).courses });
	}
	if (action === 'upload') {
		const id = (url.searchParams.get('id') || '').trim();
		const row = await db.prepare('SELECT filename, mime_type FROM note_uploads WHERE id = ?').bind(id).first<{ filename: string; mime_type: string }>();
		const scan = url.searchParams.get('part') === 'scan';
		const obj = row && (await getDriveBucket(platform)?.get(`note-uploads/${id}/${scan ? 'scan' : 'file'}`));
		if (!row || !obj) return jsonResponse({ ok: false, error: 'Photo not found' }, 404);
		return new Response(obj.body, {
			headers: { 'Content-Type': scan ? 'image/jpeg' : row.mime_type, 'Content-Disposition': disposition('inline', row.filename), 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'sandbox' }
		});
	}

	return jsonResponse({ ok: false, error: `Unknown GET action: ${action}` }, 400);
};

/**
 * Making notes (owner only). The notes themselves are edited in Obsidian.
 *   a form or a raw body                     a photo of a page: read on the rig and filed in the vault
 *   {action:'file_upload', id, course, date} files a page that was waiting
 *   {action:'delete_upload', id}
 *   {action:'lecture', file, course, date}   notes from a recording in Cosmo; answers with a job id
 *   {action:'ask', question, course, before} an answer from the notes, streamed (notesAsk.ts)
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const guard = await requireOwner(request, platform);
	if (!guard.ok) return guard.response;
	const notes = getNotesDb(platform);
	const drive = getDriveDb(platform);
	const bucket = getDriveBucket(platform);
	if (!notes || !drive || !bucket) return jsonResponse({ ok: false, error: 'Storage not available' }, 500);
	const now = Date.now();
	const ownerId = guard.auth.user.id;
	const runnerSecret = getEnvVar(platform, 'RUNNER_SECRET') || getEnvVar(platform, 'RIG_RUNNER_SECRET');
	const type = (request.headers.get('content-type') || '').toLowerCase();
	try {
		if (!type.includes('application/json')) {
			const add = (name: string, mime: string, bytes: ArrayBuffer, course: string, hint: string, taken: string) => addPhoto({ drive, notes }, bucket, { ownerId, name, mime, bytes, course, hint, taken, runnerSecret }, now);
			if (type.includes('multipart/form-data')) {
				const form = await request.formData();
				const files = form.getAll('file').filter((f): f is File => f instanceof File);
				if (!files.length) throw new KeyError('Send a photo', 400);
				const ids: string[] = [];
				for (const f of files) ids.push(await add(f.name || 'photo.jpg', f.type || 'image/jpeg', await f.arrayBuffer(), String(form.get('course') || ''), String(form.get('hint') || ''), String(form.get('taken') || '')));
				return jsonResponse({ ok: true, ids });
			}
			const h = (name: string) => decodeURIComponent(request.headers.get(name) || '');
			return jsonResponse({ ok: true, ids: [await add(h('x-filename') || 'photo.jpg', type.split(';')[0] || 'image/jpeg', await request.arrayBuffer(), h('x-course'), h('x-note-text'), h('x-taken'))] });
		}
		const body = (await request.json()) as Record<string, unknown>;
		const s = (k: string) => String(body[k] || '').trim();
		if (body.action === 'file_upload') return jsonResponse({ ok: true, ...(await fileUpload(notes, bucket, s('id'), { course: s('course'), date: s('date') }, now)) });
		if (body.action === 'delete_upload') {
			await deleteUpload(notes, bucket, s('id'));
			return jsonResponse({ ok: true });
		}
		if (body.action === 'ask') {
			if (!s('question')) throw new KeyError('Ask something', 400);
			const before = (Array.isArray(body.before) ? body.before : []).map((t: Record<string, unknown>) => ({ question: String(t?.question || ''), answer: String(t?.answer || '') }));
			return new Response(askNotes(notes, platform, { question: s('question').slice(0, 2000), course: s('course'), before }, request.signal), {
				headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }
			});
		}
		if (body.action === 'lecture') {
			const tree = getCosmoTree(platform);
			const f = await drive.prepare('SELECT name, mime_type, r2_key FROM drive_files WHERE id = ? AND owner_id = ? AND trashed_at = 0').bind(s('file'), ownerId).first<{ name: string; mime_type: string; r2_key: string }>();
			if (!tree || !f?.r2_key.startsWith(COSMO_KEY)) throw new KeyError('That recording isn’t in Cosmo', 404);
			const from = { path: tree.abs(f.r2_key.slice(COSMO_KEY.length)) };
			return jsonResponse({ ok: true, id: await queueLecture({ drive, notes }, bucket, { ownerId, name: f.name, mime: f.mime_type, from, course: s('course'), date: s('date'), runnerSecret }, now) });
		}
		return jsonResponse({ ok: false, error: 'Unknown action. Notes are edited in Obsidian' }, 400);
	} catch (err) {
		if (err instanceof KeyError) return jsonResponse({ ok: false, error: err.message }, err.status);
		throw err;
	}
};
