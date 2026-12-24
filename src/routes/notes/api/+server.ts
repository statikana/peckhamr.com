/**
 * The class notes, public and read-only. They come from the vault on the rig: notesIndex.ts keeps
 * this database in step and decides what is public.
 *   GET ?action=tree                  every note, without its text
 *   GET ?action=note&path=            one note
 *   GET ?action=search&q=[&course=]   the best sections
 *   GET ?action=asset&path=           an image a note shows
 * Owner only: the inbox for photos of handwritten notes (uploads).
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { RequestHandler } from '@sveltejs/kit';
import { normalizeNotePath } from '../../../lib/notes/organization.ts';
import { requireOwner, resolveAuth } from '../../../lib/server/auth.ts';
import { API_CORS_HEADERS, getDriveBucket, getNotesDb, randomHex } from '../../../lib/server/cf.ts';
import { searchNotes } from '../../../lib/server/notesSearch.ts';
import { getNotesIndex } from '../../../lib/server/platform.ts';

export const trailingSlash = 'ignore';

function makeUploadId(): string {
	return `nup_${Date.now()}_${randomHex(4)}`;
}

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

function base64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
	const bin = atob(b64);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) {
		out[i] = bin.charCodeAt(i);
	}
	return out;
}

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

	if (action === 'uploads') {
		const guard = await requireOwner(request, platform);
		if (!guard.ok) return guard.response;
		const res = await db
			.prepare('SELECT * FROM note_uploads ORDER BY created_at DESC LIMIT 30')
			.all<Record<string, unknown>>();
		const uploads = (res.results || []).map((r) => ({
			id: r.id,
			filename: r.filename,
			mime_type: r.mime_type,
			course_hint: r.course_hint,
			auto_route: r.auto_route,
			note_text: r.note_text,
			has_voice: Boolean(r.voice_r2_key),
			size_bytes: r.size_bytes,
			status: r.status,
			routed_to: r.routed_to,
			badge: r.badge,
			summary: r.summary,
			created_at: r.created_at,
			synced_at: r.synced_at
		}));
		return jsonResponse({ ok: true, uploads });
	}

	if (action === 'pending_uploads') {
		const guard = await requireOwner(request, platform);
		if (!guard.ok) return guard.response;
		const res = await db
			.prepare("SELECT * FROM note_uploads WHERE status = 'queued' ORDER BY created_at ASC LIMIT 20")
			.all<Record<string, unknown>>();
		const pending = (res.results || []).map((r) => ({
			id: r.id,
			filename: r.filename,
			mime_type: r.mime_type,
			course_hint: r.course_hint,
			auto_route: r.auto_route,
			note_text: r.note_text,
			has_voice: Boolean(r.voice_r2_key),
			size_bytes: r.size_bytes,
			status: r.status,
			created_at: r.created_at
		}));
		return jsonResponse({ ok: true, pending });
	}

	if (action === 'download_upload') {
		const guard = await requireOwner(request, platform);
		if (!guard.ok) return guard.response;
		const bucket = getDriveBucket(platform);
		if (!bucket) return jsonResponse({ ok: false, error: 'DRIVE_BUCKET R2 binding not available' }, 500);

		const id = (url.searchParams.get('id') || '').trim();
		const part = url.searchParams.get('part') === 'voice' ? 'voice' : 'file';
		const row = await db
			.prepare('SELECT * FROM note_uploads WHERE id = ?')
			.bind(id)
			.first<{ filename: string; mime_type: string; r2_key: string; voice_r2_key: string }>();
		if (!row) return jsonResponse({ ok: false, error: 'Note upload not found' }, 404);

		const r2Key = part === 'voice' ? row.voice_r2_key : row.r2_key;
		if (!r2Key) return jsonResponse({ ok: false, error: 'Requested upload blob not present' }, 404);

		const obj = await bucket.get(r2Key);
		if (!obj) return jsonResponse({ ok: false, error: 'Blob not found in R2 storage' }, 404);

		const contentType =
			part === 'voice'
				? obj.httpMetadata?.contentType || 'audio/webm'
				: row.mime_type || obj.httpMetadata?.contentType || 'application/octet-stream';
		const fname = part === 'voice' ? `${id}_voice.webm` : row.filename;
		return new Response(obj.body, {
			status: 200,
			headers: {
				'Content-Type': contentType,
				'Content-Disposition': `inline; filename="${encodeURIComponent(fname)}"`,
				'Cache-Control': 'private, max-age=3600',
				...API_CORS_HEADERS
			}
		});
	}

	return jsonResponse({ ok: false, error: `Unknown GET action: ${action}` }, 400);
};

/** The photo inbox. Notes themselves are edited in Obsidian. */
export const POST: RequestHandler = async ({ request, platform }) => {
	const db = getNotesDb(platform);
	if (!db) return jsonResponse({ ok: false, error: 'NOTES_DB binding not available' }, 500);
	const guard = await requireOwner(request, platform);
	if (!guard.ok) return guard.response;

	const now = Date.now();
	const contentType = (request.headers.get('content-type') || '').toLowerCase();

	// Support multipart/form-data or raw binary upload directly to Note Upload Inbox (from iOS Shortcuts or /notes UI)
	if (contentType.includes('multipart/form-data')) {
		const bucket = getDriveBucket(platform);
		if (!bucket) return jsonResponse({ ok: false, error: 'DRIVE_BUCKET R2 binding not available' }, 500);
		const form = await request.formData();
		const file = form.get('file');
		if (!(file instanceof File)) {
			return jsonResponse({ ok: false, error: 'Missing file in form data' }, 400);
		}
		const voice = form.get('voice');
		const courseHint = String(form.get('course_hint') || 'auto');
		const autoRoute = String(form.get('auto_route') ?? '1') === '0' ? 0 : 1;
		const noteText = String(form.get('note_text') || '');
		const id = makeUploadId();
		const filename = file.name || `note_${now}.jpg`;
		const mimeType = file.type || 'image/jpeg';
		const r2Key = `note-uploads/${id}/file`;

		const buf = await file.arrayBuffer();
		await bucket.put(r2Key, buf, { httpMetadata: { contentType: mimeType } });

		let voiceR2Key = '';
		if (voice instanceof File && voice.size > 0) {
			voiceR2Key = `note-uploads/${id}/voice`;
			await bucket.put(voiceR2Key, await voice.arrayBuffer(), {
				httpMetadata: { contentType: voice.type || 'audio/webm' }
			});
		}

		await db
			.prepare(
				`INSERT INTO note_uploads
				 (id, filename, mime_type, r2_key, voice_r2_key, course_hint, auto_route, note_text, size_bytes, status, created_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)`
			)
			.bind(id, filename, mimeType, r2Key, voiceR2Key, courseHint, autoRoute, noteText, buf.byteLength, now)
			.run();

		return jsonResponse({
			ok: true,
			id,
			filename,
			size_bytes: buf.byteLength,
			has_voice: Boolean(voiceR2Key),
			status: 'queued'
		});
	}

	if (!contentType.includes('application/json')) {
		const bucket = getDriveBucket(platform);
		if (!bucket) return jsonResponse({ ok: false, error: 'DRIVE_BUCKET R2 binding not available' }, 500);
		const rawFname = request.headers.get('x-filename') || `note_${now}.jpg`;
		const filename = decodeURIComponent(rawFname);
		const courseHint = request.headers.get('x-course') || 'auto';
		const autoRoute = request.headers.get('x-auto-route') === '0' ? 0 : 1;
		const noteText = decodeURIComponent(request.headers.get('x-note-text') || '');
		const mimeType = contentType.split(';')[0].trim() || 'image/jpeg';
		const id = makeUploadId();
		const r2Key = `note-uploads/${id}/file`;
		const buf = await request.arrayBuffer();
		await bucket.put(r2Key, buf, { httpMetadata: { contentType: mimeType } });

		await db
			.prepare(
				`INSERT INTO note_uploads
				 (id, filename, mime_type, r2_key, voice_r2_key, course_hint, auto_route, note_text, size_bytes, status, created_at)
				 VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, 'queued', ?)`
			)
			.bind(id, filename, mimeType, r2Key, courseHint, autoRoute, noteText, buf.byteLength, now)
			.run();

		return jsonResponse({ ok: true, id, filename, size_bytes: buf.byteLength, status: 'queued' });
	}

	const body = (await request.json()) as Record<string, any>;
	const action = String(body.action || '');

	if (action === 'upload_note') {
		const bucket = getDriveBucket(platform);
		if (!bucket) return jsonResponse({ ok: false, error: 'DRIVE_BUCKET R2 binding not available' }, 500);
		const filename = String(body.filename || `note_${now}.jpg`);
		const mimeType = String(body.mime_type || 'image/jpeg');
		const courseHint = String(body.course_hint || 'auto');
		const autoRoute = body.auto_route === false || body.auto_route === 0 ? 0 : 1;
		const noteText = String(body.note_text || '');
		let b64 = String(body.data_b64 || '');
		const commaIdx = b64.indexOf(',');
		if (b64.startsWith('data:') && commaIdx !== -1) b64 = b64.slice(commaIdx + 1);
		if (!b64) return jsonResponse({ ok: false, error: 'Missing file data' }, 400);

		const bytes = base64ToUint8Array(b64);
		const id = makeUploadId();
		const r2Key = `note-uploads/${id}/file`;
		await bucket.put(r2Key, bytes, { httpMetadata: { contentType: mimeType } });

		let voiceR2Key = '';
		let voiceB64 = String(body.voice_b64 || '');
		if (voiceB64) {
			const vc = voiceB64.indexOf(',');
			if (voiceB64.startsWith('data:') && vc !== -1) voiceB64 = voiceB64.slice(vc + 1);
			const vBytes = base64ToUint8Array(voiceB64);
			voiceR2Key = `note-uploads/${id}/voice`;
			await bucket.put(voiceR2Key, vBytes, {
				httpMetadata: { contentType: String(body.voice_mime || 'audio/webm') }
			});
		}

		await db
			.prepare(
				`INSERT INTO note_uploads
				 (id, filename, mime_type, r2_key, voice_r2_key, course_hint, auto_route, note_text, size_bytes, status, created_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)`
			)
			.bind(id, filename, mimeType, r2Key, voiceR2Key, courseHint, autoRoute, noteText, bytes.byteLength, now)
			.run();

		return jsonResponse({
			ok: true,
			id,
			filename,
			size_bytes: bytes.byteLength,
			has_voice: Boolean(voiceR2Key),
			status: 'queued'
		});
	}

	if (action === 'ack_upload') {
		const id = String(body.id || '').trim();
		const status = String(body.status || 'synced').trim();
		const routedTo = String(body.routed_to || '');
		const badge = String(body.badge || '');
		const summary = String(body.summary || '');
		if (!id) return jsonResponse({ ok: false, error: 'Missing upload id' }, 400);
		await db
			.prepare(
				`UPDATE note_uploads
				 SET status = ?, synced_at = ?,
				     routed_to = COALESCE(NULLIF(?, ''), routed_to),
				     badge = COALESCE(NULLIF(?, ''), badge),
				     summary = COALESCE(NULLIF(?, ''), summary)
				 WHERE id = ?`
			)
			.bind(status, now, routedTo, badge, summary, id)
			.run();
		return jsonResponse({ ok: true, id, status });
	}

	if (action === 'delete_upload') {
		const id = String(body.id || '').trim();
		const row = await db
			.prepare('SELECT r2_key, voice_r2_key FROM note_uploads WHERE id = ?')
			.bind(id)
			.first<{ r2_key: string; voice_r2_key: string }>();
		const bucket = getDriveBucket(platform);
		if (bucket && row) {
			if (row.r2_key) await bucket.delete(row.r2_key).catch(() => {});
			if (row.voice_r2_key) await bucket.delete(row.voice_r2_key).catch(() => {});
		}
		await db.prepare('DELETE FROM note_uploads WHERE id = ?').bind(id).run();
		return jsonResponse({ ok: true, deleted: id });
	}

	return jsonResponse({ ok: false, error: `Unknown POST action: ${action}. Notes are edited in Obsidian` }, 400);
};
