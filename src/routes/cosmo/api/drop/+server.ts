/**
 * Public upload-link API (no sign-in; the token is the credential). See lib/server/uploadLinks.ts.
 *   GET  ?token=                         link info for the upload page
 *   POST {action:'start'|'complete'|'abort', token, ...}
 *   PUT  ?token=&file_id=&part=N         one raw part of the file
 *   PUT  ?token=&name=[&from=]           a whole file (up to one part) in a single request
 */
import type { RequestHandler } from '@sveltejs/kit';
import { getDriveBucket, getDriveDb, jsonResponse } from '../../../../lib/server/cf.ts';
import {
	UploadLinkError,
	abortUpload,
	completeUpload,
	startUpload,
	uploadLinkInfo,
	uploadPart,
	uploadSmallFile,
	type MultipartBucket
} from '../../../../lib/server/uploadLinks.ts';
import { notifyUpload } from '../../../../lib/server/webPush.ts';

export const trailingSlash = 'ignore';

const NO_STORE = { 'Cache-Control': 'no-store' };

function fail(err: unknown): Response {
	if (err instanceof UploadLinkError) return jsonResponse({ ok: false, error: err.message }, err.status, NO_STORE);
	console.error('upload link error', err);
	return jsonResponse({ ok: false, error: 'Upload failed on the server' }, 500, NO_STORE);
}

/** Push to the owner's devices after the response is sent; a failed push never fails the upload. */
function notifyLater(platform: App.Platform | undefined, db: D1Database, fileId: string) {
	const work = notifyUpload(db, fileId).catch((err) => console.warn('upload notification failed', err));
	if (platform?.ctx?.waitUntil) platform.ctx.waitUntil(work);
}

function bindings(platform: App.Platform | undefined) {
	const db = getDriveDb(platform);
	const bucket = getDriveBucket(platform) as unknown as MultipartBucket | undefined;
	if (!db || !bucket) throw new UploadLinkError('Storage not available', 500);
	return { db, bucket };
}

export const GET: RequestHandler = async ({ url, platform }) => {
	try {
		const { db } = bindings(platform);
		const link = await uploadLinkInfo(db, (url.searchParams.get('token') || '').trim(), Date.now());
		return jsonResponse({ ok: true, link }, 200, NO_STORE);
	} catch (err) {
		return fail(err);
	}
};

export const POST: RequestHandler = async ({ request, platform }) => {
	try {
		const { db, bucket } = bindings(platform);
		const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
		const token = String(body.token || '').trim();
		const fileId = String(body.file_id || '').trim();
		const now = Date.now();
		if (body.action === 'start') {
			const started = await startUpload(
				db,
				bucket,
				token,
				{ name: String(body.name || ''), size: Number(body.size), mime: String(body.mime || ''), uploader: String(body.uploader || '') },
				now
			);
			return jsonResponse({ ok: true, ...started }, 200, NO_STORE);
		}
		if (body.action === 'complete') {
			const parts = Array.isArray(body.parts) ? (body.parts as Array<{ part_number: number; etag: string }>) : [];
			const file = await completeUpload(db, bucket, token, fileId, parts, now);
			notifyLater(platform, db, file.id);
			const link = await uploadLinkInfo(db, token, now);
			return jsonResponse({ ok: true, file, link }, 200, NO_STORE);
		}
		if (body.action === 'abort') {
			await abortUpload(db, bucket, token, fileId);
			return jsonResponse({ ok: true }, 200, NO_STORE);
		}
		return jsonResponse({ ok: false, error: 'Unknown action' }, 400, NO_STORE);
	} catch (err) {
		return fail(err);
	}
};

export const PUT: RequestHandler = async ({ url, request, platform }) => {
	try {
		const { db, bucket } = bindings(platform);
		const length = Number(request.headers.get('content-length'));
		if (!request.body || !Number.isFinite(length) || length <= 0) throw new UploadLinkError('Content-Length required', 411);
		const token = (url.searchParams.get('token') || '').trim();
		const fileId = (url.searchParams.get('file_id') || '').trim();
		// Workers: stream straight into R2 (FixedLengthStream gives R2 the length it needs).
		// Elsewhere (vite dev, Node) buffer it; a request carries at most UPLOAD_PART_BYTES.
		const body = async () =>
			typeof FixedLengthStream === 'function'
				? request.body!.pipeThrough(new FixedLengthStream(length))
				: await request.arrayBuffer();

		if (!fileId) {
			const now = Date.now();
			const file = await uploadSmallFile(
				db,
				bucket,
				token,
				{
					name: url.searchParams.get('name') || decodeURIComponent(request.headers.get('x-filename') || ''),
					mime: (request.headers.get('content-type') || '').split(';')[0].trim(),
					uploader: url.searchParams.get('from') || ''
				},
				length,
				await body(),
				now
			);
			notifyLater(platform, db, file.id);
			return jsonResponse({ ok: true, file, link: await uploadLinkInfo(db, token, now) }, 200, NO_STORE);
		}

		const part = await uploadPart(db, bucket, token, fileId, Number(url.searchParams.get('part')), length, await body());
		return jsonResponse({ ok: true, ...part }, 200, NO_STORE);
	} catch (err) {
		return fail(err);
	}
};
