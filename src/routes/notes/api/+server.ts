/**
 * The class notes, read-only. They come from the vault on the rig: notes/vaultIndex.ts keeps this
 * database in step. Ryan reads all of them; everyone else those that are published.
 *   GET ?action=tree                  every note, without its text
 *   GET ?action=note&path=            one note
 *   GET ?action=search&q=[&course=]   the best sections
 *   GET ?action=asset&path=           an image a note shows
 * Owner only: ?action=uploads (photos of pages, and the courses), ?action=upload&id=[&part=scan], and
 * ?action=overview (what’s open in each course: recordings without notes, photos, exams; and how far recordings are), and
 * ?action=exam_talk&course= (what was said about each of its exams).
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { RequestHandler } from '@sveltejs/kit';
import { dayOf } from '../../../lib/blog/post.ts';
import { normalizeNotePath } from '../../../lib/notes/organization.ts';
import { isSearcher, requireOwner, resolveAuth } from '../../../lib/server/auth/auth.ts';
import { API_CORS_HEADERS, disposition } from '../../../lib/server/platform/http.ts';
import { env, services } from '../../../lib/server/platform/services.ts';
import { KeyError } from '../../../lib/server/cosmo/keys.ts';
import { COSMO_KEY } from '../../../lib/server/cosmo/tree.ts';
import { addPhoto, deleteUpload, fileUpload, listUploads, noteCourses, queueLecture } from '../../../lib/server/notes/jobs.ts';
import { ask, passagesFor } from '../../../lib/server/search/ask.ts';
import { lecturesArrived, saveLecturesSeen } from '../../../lib/server/notes/arrivals.ts';
import { queueRecordingBatch } from '../../../lib/server/notes/batch.ts';
import { examKey, examTalk, hideMention } from '../../../lib/server/notes/examTalk.ts';
import { courseOverview } from '../../../lib/server/notes/overview.ts';
import { searchNotes } from '../../../lib/server/notes/search.ts';
import { PUBLIC } from '../../../lib/server/notes/vaultIndex.ts';
import { getNotesIndex, waitUntil } from '../../../lib/server/platform/platform.ts';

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

export const GET: RequestHandler = async ({ url, request }) => {
	const db = services().index;
	const action = url.searchParams.get('action') || 'tree';

	const owner = !!(await resolveAuth(request).catch(() => null))?.isOwner;
	const today = dayOf();
	/** Everyone else: only what's published. */
	const may = `(${owner ? 1 : 0} OR (${PUBLIC}))`;

	if (action === 'tree') {
		const { results } = await db.prepare(`SELECT path, course, title, sha256, size_bytes, updated_at, doc_date, tags_json, published FROM notes WHERE ${may} ORDER BY course, path`).bind(today).all<Record<string, unknown>>();
		return jsonResponse({
			ok: true,
			is_owner: owner,
			notes: results.map(({ tags_json, published, ...n }) => ({ ...n, tags: tagsOf(tags_json), public: !!published && String(published) <= today }))
		});
	}

	if (action === 'note') {
		const path = normalizeNotePath(url.searchParams.get('path') || '');
		const note = path && (await db.prepare(`SELECT path, course, title, content, sha256, size_bytes, updated_at, doc_date, tags_json FROM notes WHERE path = ? AND ${may}`).bind(path, today).first<Record<string, unknown>>());
		if (!note) return jsonResponse({ ok: false, error: 'Note not found' }, 404);
		const { tags_json, ...n } = note;
		return jsonResponse({ ok: true, note: { ...n, tags: tagsOf(tags_json) } });
	}

	if (action === 'search') {
		const course = (url.searchParams.get('course') || '').trim().toLowerCase();
		return jsonResponse({ ok: true, hits: await searchNotes(db, url.searchParams.get('q') || '', { course: course === 'all' ? '' : course, limit: 20, publicOn: owner ? '' : today }) });
	}

	if (action === 'asset') {
		// Only files that notes show are in the table (notes/vaultIndex.ts).
		const path = (url.searchParams.get('path') || '').replace(/^\/+/, '').replace(/^classes\//, '');
		const row = await db.prepare(`SELECT mime_type, sha256 FROM note_assets WHERE path = ? AND ${may}`).bind(path, today).first<{ mime_type: string; sha256: string }>();
		const file = row && (await getNotesIndex()?.open(path));
		const st = file && (await stat(file).catch(() => null));
		if (!row || !file || !st) return jsonResponse({ ok: false, error: 'File not found' }, 404);
		const headers = {
			'Content-Type': row.mime_type,
			'Cache-Control': 'private, max-age=3600',
			ETag: `"${row.sha256}"`,
			'X-Content-Type-Options': 'nosniff',
			// An SVG opened by itself must not run as a page of this site.
			...(row.mime_type === 'application/pdf' ? {} : { 'Content-Security-Policy': 'sandbox' }),
			...API_CORS_HEADERS
		};
		if (request.headers.get('if-none-match') === headers.ETag) return new Response(null, { status: 304, headers });
		return new Response(Readable.toWeb(createReadStream(file)) as unknown as ReadableStream, { headers: { ...headers, 'Content-Length': String(st.size) } });
	}

	const guard = await requireOwner(request);
	if (!guard.ok) return guard.response;
	if (action === 'uploads') {
		return jsonResponse({ ok: true, uploads: await listUploads(services().site), courses: (await noteCourses(db)).courses });
	}
	if (action === 'overview') return jsonResponse({ ok: true, ...(await courseOverview({ site: services().site, index: db }, Date.now())) });
	if (action === 'exam_talk') {
		const talk = await examTalk({ site: services().site, index: db }, (await noteCourses(db)).courses);
		return jsonResponse({ ok: true, exams: (talk.get(url.searchParams.get('course') || '') ?? []).filter((e) => e.said.length).map((e) => ({ key: examKey(e.exam), said: e.said })) });
	}
	if (action === 'upload') {
		const id = (url.searchParams.get('id') || '').trim();
		const row = await services().site.prepare('SELECT filename, mime_type FROM note_uploads WHERE id = ?').bind(id).first<{ filename: string; mime_type: string }>();
		const scan = url.searchParams.get('part') === 'scan';
		const obj = row && (await services().files?.get(`note-uploads/${id}/${scan ? 'scan' : 'file'}`));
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
 *   {action:'ask', question, course, notes_only, before} an answer from the notes and Cosmo's files, streamed (search/ask.ts)
 *   {action:'passages', question, course, notes_only, limit}  what it would answer from, for the chat's models (its token may only do this)
 *   {action:'recording_batch', folder, op: lecture_notes|transcribe, course} every recording in a Cosmo folder, queued in the background (notes/batch.ts)
 *   {action:'hide_mention', file, at, said, hidden}  a remark about an exam that's wrong, or not after all
 *   {action:'lectures_seen', folders, needs, until} the laptop looked for new lectures (notes/arrivals.ts)
 */
export const POST: RequestHandler = async ({ request }) => {
	const type = (request.headers.get('content-type') || '').toLowerCase();
	const body = type.includes('application/json') ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {};
	const s = (k: string) => String(body[k] || '').trim();
	const index = services().index;
	if (body.action === 'passages' && (await isSearcher(request))) return passages();
	const guard = await requireOwner(request);
	if (!guard.ok) return guard.response;
	const site = services().site;
	const bucket = services().files;
	if (!index || !site || !bucket) return jsonResponse({ ok: false, error: 'Storage not available' }, 500);
	const now = Date.now();
	const ownerId = guard.auth.user.id;
	const runnerSecret = env('RUNNER_SECRET') || env('RIG_RUNNER_SECRET');
	try {
		if (!type.includes('application/json')) {
			const add = (name: string, mime: string, bytes: ArrayBuffer, course: string, hint: string, taken: string) => addPhoto({ site, index }, bucket, { ownerId, name, mime, bytes, course, hint, taken, runnerSecret }, now);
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
		if (body.action === 'passages') return await passages();
		if (body.action === 'file_upload') return jsonResponse({ ok: true, ...(await fileUpload(site, bucket, s('id'), { course: s('course'), date: s('date') }, now)) });
		if (body.action === 'delete_upload') {
			await deleteUpload(site, bucket, s('id'));
			return jsonResponse({ ok: true });
		}
		if (body.action === 'hide_mention') {
			if (!s('file') || !s('said') || !Number.isInteger(body.at)) throw new KeyError('Which remark?', 400);
			await hideMention(site, { file: s('file'), at: Number(body.at), said: s('said').slice(0, 300), hidden: body.hidden !== false }, now);
			return jsonResponse({ ok: true });
		}
		if (body.action === 'ask') {
			if (!s('question')) throw new KeyError('Ask something', 400);
			const before = (Array.isArray(body.before) ? body.before : []).map((t: Record<string, unknown>) => ({ question: String(t?.question || ''), answer: String(t?.answer || '') }));
			return new Response(ask(index, { question: s('question').slice(0, 2000), course: s('course'), notesOnly: body.notes_only === true, before }, request.signal, fetch, (q) => {
				site.prepare('INSERT INTO questions (at, question, course, found, outcome) VALUES (?, ?, ?, ?, ?)').bind(now, q.question, q.course, JSON.stringify(q.found), q.outcome).run().catch((err) => console.error('[ask]', err));
			}), {
				headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }
			});
		}
		if (body.action === 'recording_batch') {
			const tree = services().cosmo;
			if (!tree) throw new KeyError('Cosmo isn’t available', 503);
			const op = s('op') === 'transcribe' ? 'transcribe' : 'lecture_notes';
			const job = { ownerId, folderId: s('folder'), op, course: s('course'), runnerSecret } as const;
			// Answer with the plan at once; queueing copies and hashes every recording, which takes minutes.
			const plan = await queueRecordingBatch({ site, index }, bucket, tree, job, now, true);
			if (plan.queued.length) {
				waitUntil(
					queueRecordingBatch({ site, index }, bucket, tree, job, now).then(
						(r) => console.log(`[notes] batch ${op}: ${r.queued.length} queued, ${r.skipped.length} skipped`),
						(err) => console.error('[notes] batch failed:', err)
					)
				);
			}
			return jsonResponse({ ok: true, queuing: plan.queued.map((q) => q.name), skipped: plan.skipped });
		}
		if (body.action === 'lectures_seen') {
			const tree = services().cosmo;
			if (!tree) throw new KeyError('Cosmo isn’t available', 503);
			await saveLecturesSeen(site, body, now);
			const folders = (Array.isArray(body.folders) ? body.folders : []).map(String).slice(0, 50);
			// Hashing whole recordings takes a while, and the laptop needn't wait for it.
			if (folders.length) waitUntil(lecturesArrived({ site, index }, bucket, tree, { ownerId, folders, runnerSecret }, now).then((r) => console.log('[notes] lectures arrived:', JSON.stringify(r)), (err) => console.error('[notes] lectures arrived:', err)));
			return jsonResponse({ ok: true });
		}
		if (body.action === 'lecture') {
			const tree = services().cosmo;
			const f = await site.prepare('SELECT name, mime_type, r2_key FROM drive_files WHERE id = ? AND owner_id = ? AND trashed_at = 0').bind(s('file'), ownerId).first<{ name: string; mime_type: string; r2_key: string }>();
			if (!tree || !f?.r2_key.startsWith(COSMO_KEY)) throw new KeyError('That recording isn’t in Cosmo', 404);
			const from = { path: tree.abs(f.r2_key.slice(COSMO_KEY.length)) };
			return jsonResponse({ ok: true, id: await queueLecture({ site, index }, bucket, { ownerId, name: f.name, mime: f.mime_type, from, course: s('course'), date: s('date'), runnerSecret, cosmoFileId: s('file') }, now) });
		}
		return jsonResponse({ ok: false, error: 'Unknown action. Notes are edited in Obsidian' }, 400);
	} catch (err) {
		if (err instanceof KeyError) return jsonResponse({ ok: false, error: err.message }, err.status);
		throw err;
	}

	async function passages() {
		if (!s('question')) return jsonResponse({ ok: false, error: 'Search for something' }, 400);
		const limit = Math.min(20, Math.max(1, Number(body.limit) || 8));
		return jsonResponse({ ok: true, passages: await passagesFor(index, s('question').slice(0, 1000), { course: s('course').toLowerCase(), notesOnly: body.notes_only === true }, limit, process.env.PUBLIC_ORIGIN || 'https://peckhamr.com', fetch, request.signal) });
	}
};
