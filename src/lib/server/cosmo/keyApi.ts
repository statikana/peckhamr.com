/**
 * Public access-key API (no sign-in; the key's token is the credential), served at
 * /cosmo/api/key. What a key may do is in cosmo/keys.ts.
 *
 *   GET  ?token=                              key info, plus its files when it can view
 *   GET  ?token=&file=<id>[&download=1]       stream a file (view; a file key may omit file)
 *   POST {token, action:'start', name, size, mime, uploader}       add a file (parts follow)
 *   POST {token, action:'start', replace_file_id, size, ...}       replace a file (edit)
 *   POST {token, action:'complete', file_id, parts:[{part_number, etag}]}
 *   POST {token, action:'abort', file_id}
 *   POST {token, action:'rename', file_id, name}  |  {token, action:'delete', file_id}
 *   POST {token, action:'describe', ids:[...]}    files this key may edit/delete, for add-only pages
 *   PUT  ?token=&file_id=&part=N                  one raw part
 *   PUT  ?token=&name=[&from=]                    a whole file in one request (X-Filename works too; Cloudflare stops at 100 MB)
 *   PUT  ?token=&replace=<file id>[&name=]        replace a file in one request
 */
import type { RequestHandler } from '@sveltejs/kit';
import { jsonResponse } from '../platform/http.ts';
import { services } from '../platform/services.ts';
import { note } from '../platform/activity.ts';
import {
	KeyError,
	abortUpload,
	completeUpload,
	deleteFile,
	describeFiles,
	fileForDownload,
	getKey,
	keyInfo,
	linkName,
	mimeFor,
	nameFrom,
	listKeyFiles,
	renameFile,
	startReplace,
	startUpload,
	uploadPart,
	uploadAtOnce,
	type PartStore
} from './keys.ts';
import { streamFile } from '../platform/streamFile.ts';
import { notifyUpload } from '../platform/webPush.ts';
import { waitUntil } from '../platform/platform.ts';

const NO_STORE = { 'Cache-Control': 'no-store' };

function fail(err: unknown): Response {
	if (err instanceof KeyError) return jsonResponse({ ok: false, error: err.message }, err.status, NO_STORE);
	console.error('access key error', err);
	return jsonResponse({ ok: false, error: 'Request failed on the server' }, 500, NO_STORE);
}

function bindings() {
	const db = services().site;
	const bucket = services().files;
	if (!db || !bucket) throw new KeyError('Storage not available', 500);
	const tree = services().cosmo;
	return {
		db,
		bucket,
		mp: bucket as unknown as PartStore,
		tree,
		/** Changes to the drive, made with its folder in step before and after. */
		commit: <T>(fn: () => Promise<T>): Promise<T> => (tree ? tree.change(fn) : fn())
	};
}

/** Push to the owner's devices after the response is sent; a failed push never fails the upload. */
function notifyLater(db: Database, fileId: string, updated = false) {
	const work = notifyUpload(db, fileId, updated).catch((err) => console.warn('upload notification failed', err));
	waitUntil(work);
}

/** Key info plus its files when it can view. */
async function infoPayload(db: Database, token: string, now: number) {
	const key = await getKey(db, token);
	const info = await keyInfo(db, key, now);
	const files = key.can_view !== 'none' && info.status !== 'expired' ? await listKeyFiles(db, key, now) : [];
	return { key: info, files };
}

export const GET: RequestHandler = async ({ url, request }) => {
	try {
		const { db, bucket, tree } = bindings();
		const token = (url.searchParams.get('token') || '').trim();
		const now = Date.now();
		const fileParam = url.searchParams.get('file');
		if (fileParam !== null) {
			const key = await getKey(db, token);
			let f = await fileForDownload(db, key, fileParam.trim(), now);
			// Moved or renamed on disk since the last look.
			if (tree && !(await bucket.head(f.r2_key))) {
				await tree.sync();
				f = await fileForDownload(db, key, fileParam.trim(), now);
			}
			// A video asks for its later parts one by one; the first says enough.
			if (/^(bytes=0-|$)/.test(request.headers.get('range') || '')) note('link_get', linkName(key), f.name);
			return await streamFile(bucket, f.r2_key, f.name, f.mime_type, request, url.searchParams.get('download') === '1');
		}
		await tree?.sync();
		return jsonResponse({ ok: true, ...(await infoPayload(db, token, now)) }, 200, NO_STORE);
	} catch (err) {
		return fail(err);
	}
};

export const POST: RequestHandler = async ({ request }) => {
	try {
		const { db, mp, commit } = bindings();
		const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
		const token = String(body.token || '').trim();
		const fileId = String(body.file_id || '').trim();
		const now = Date.now();
		const key = await getKey(db, token);

		switch (body.action) {
			case 'start': {
				const size = Number(body.size);
				const started = body.replace_file_id
					? await startReplace(db, mp, key, String(body.replace_file_id), { name: body.name ? String(body.name) : undefined, size, mime: String(body.mime || '') }, now)
					: await startUpload(db, mp, key, { name: String(body.name || ''), size, mime: String(body.mime || ''), uploader: String(body.uploader || '') }, now);
				return jsonResponse({ ok: true, ...started }, 200, NO_STORE);
			}
			case 'complete': {
				const parts = Array.isArray(body.parts) ? (body.parts as Array<{ part_number: number; etag: string }>) : [];
				const file = await completeUpload(db, mp, key, fileId, parts, now, commit);
				note('link_put', linkName(key), file.name);
				notifyLater(db, file.id, !!file.replaced);
				return jsonResponse({ ok: true, file, ...(await infoPayload(db, token, now)) }, 200, NO_STORE);
			}
			case 'abort':
				await abortUpload(db, mp, key, fileId);
				return jsonResponse({ ok: true }, 200, NO_STORE);
			case 'rename': {
				const file = await commit(() => renameFile(db, key, fileId, String(body.name || ''), now));
				note('link_change', linkName(key), `renamed ${file.name}`);
				return jsonResponse({ ok: true, file }, 200, NO_STORE);
			}
			case 'delete': {
				const file = await commit(() => deleteFile(db, key, fileId, now));
				note('link_change', linkName(key), `deleted ${file.name}`);
				return jsonResponse({ ok: true, file, ...(await infoPayload(db, token, now)) }, 200, NO_STORE);
			}
			case 'describe': {
				const raw = Array.isArray(body.ids) ? body.ids : [];
				return jsonResponse({ ok: true, files: await describeFiles(db, key, raw.map((x) => String(x || '')), now) }, 200, NO_STORE);
			}
			default:
				return jsonResponse({ ok: false, error: 'Unknown action' }, 400, NO_STORE);
		}
	} catch (err) {
		return fail(err);
	}
};

export const PUT: RequestHandler = async ({ url, request }) => {
	try {
		const { db, mp, commit } = bindings();
		const length = Number(request.headers.get('content-length'));
		if (!request.body || !Number.isFinite(length) || length <= 0) throw new KeyError('Content-Length required', 411);
		const token = (url.searchParams.get('token') || '').trim();
		const fileId = (url.searchParams.get('file_id') || '').trim();
		const key = await getKey(db, token);
		// Buffered: a request carries at most one part.
		const body = async () => await request.arrayBuffer();

		if (!fileId) {
			const now = Date.now();
			const replaceId = (url.searchParams.get('replace') || '').trim() || undefined;
			const sent = request.headers.get('content-type') || '';
			const name = url.searchParams.get('name') || nameFrom(request.headers.get('x-filename') || '', sent);
			const file = await uploadAtOnce(
				db,
				mp,
				key,
				{
					name,
					mime: mimeFor(sent, name),
					uploader: url.searchParams.get('from') || ''
				},
				length,
				request.body,
				now,
				replaceId,
				commit
			);
			note('link_put', linkName(key), file.name);
			notifyLater(db, file.id, !!file.replaced);
			return jsonResponse({ ok: true, file, ...(await infoPayload(db, token, now)) }, 200, NO_STORE);
		}

		const part = await uploadPart(db, mp, key, fileId, Number(url.searchParams.get('part')), length, await body());
		return jsonResponse({ ok: true, ...part }, 200, NO_STORE);
	} catch (err) {
		return fail(err);
	}
};
