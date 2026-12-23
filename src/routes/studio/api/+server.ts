/**
 * Studio API: see lib/server/studioApi.ts.
 *
 *   POST ?op=convert|transcribe|ocr&name=&format=[&options=<json>][&save=1][&folder_id=]   raw file body
 *   POST ?op=tex&name=paper.zip[&main=paper.tex][&engine=pdflatex|xelatex|lualatex][&save=1]  (.tex or .zip)
 *        auth: Authorization: Bearer pk_… (owner) or ?key=<access key with Studio permission>
 *   GET  ?job=<id>                 status; transcribe/OCR text comes inline when done
 *   GET  ?job=<id>&download=1      the converted file
 *   GET                            usage, rig/laptop status and what the caller may do
 */
import type { RequestHandler } from '@sveltejs/kit';
import { resolveAuth } from '../../../lib/server/auth.ts';
import { getDriveBucket, getDriveDb, getEnvVar, jsonResponse } from '../../../lib/server/cf.ts';
import { KeyError, assertOpen, getKey, mimeFor, type KeyRow } from '../../../lib/server/driveKeys.ts';
import { streamR2File } from '../../../lib/server/r2Stream.ts';
import {
	MEDIA_OPS,
	OWNER_MAX_BYTES,
	STUDIO_OPS,
	TEX_MAX_BYTES,
	buildJobOptions,
	buildTexOptions,
	getJob,
	jobView,
	queueJob,
	saveTarget,
	type StudioOp
} from '../../../lib/server/studioApi.ts';

export const trailingSlash = 'ignore';

const NO_STORE = { 'Cache-Control': 'no-store' };
const PC_ONLINE_MS = 45_000;

function fail(err: unknown): Response {
	if (err instanceof KeyError) return jsonResponse({ ok: false, error: err.message }, err.status, NO_STORE);
	console.error('studio api error', err);
	return jsonResponse({ ok: false, error: 'Request failed on the server' }, 500, NO_STORE);
}

interface Caller {
	ownerId: string;
	key: KeyRow | null;
	maxBytes: number;
}

/** The owner (session or API token), or an open access key with the Studio permission. */
async function caller(request: Request, url: URL, platform: App.Platform | undefined, db: D1Database, now: number): Promise<Caller> {
	const token = (url.searchParams.get('key') || request.headers.get('x-key') || '').trim();
	if (token) {
		const key = await getKey(db, token);
		if (!key.can_convert && !key.can_tex) throw new KeyError('This key can’t use Studio', 403);
		assertOpen(key, now);
		return { ownerId: key.owner_id, key, maxBytes: key.max_file_bytes };
	}
	const auth = await resolveAuth(request, platform).catch(() => null);
	if (!auth?.isOwner) throw new KeyError('Sign in, send an API token (Authorization: Bearer pk_…), or add ?key=', 401);
	return { ownerId: auth.user.id, key: null, maxBytes: OWNER_MAX_BYTES };
}

/** The rig runner checks in every time it asks for work (every few seconds while idle). */
async function runnerOnline(db: D1Database, now: number): Promise<boolean> {
	const row = await db.prepare("SELECT updated_at FROM device_state WHERE key = 'runner_last_seen'").first<{ updated_at: number }>();
	return now - Number(row?.updated_at || 0) < 60_000;
}

async function pcOnline(db: D1Database, now: number): Promise<boolean> {
	const row = await db.prepare("SELECT value FROM device_state WHERE key = 'last_heartbeat'").first<{ value: string }>();
	return now - Number(row?.value || 0) < PC_ONLINE_MS;
}

export const GET: RequestHandler = async ({ url, request, platform }) => {
	try {
		const db = getDriveDb(platform);
		const bucket = getDriveBucket(platform);
		if (!db || !bucket) throw new KeyError('Storage not available', 500);
		const now = Date.now();
		const who = await caller(request, url, platform, db, now);
		const keyParam = who.key ? `&key=${who.key.token}` : '';
		const base = `${url.origin}/studio/api`;
		const jobId = (url.searchParams.get('job') || '').trim();

		if (!jobId) {
			return jsonResponse(
				{
					ok: true,
					pc_online: await pcOnline(db, now),
					runner_online: await runnerOnline(db, now),
					ops: who.key ? STUDIO_OPS.filter((o) => (o === 'tex' ? who.key!.can_tex : who.key!.can_convert)) : STUDIO_OPS,
					max_file_bytes: who.maxBytes,
					can_save: who.key ? !!who.key.can_add && who.key.target_type === 'folder' : true,
					usage: {
						submit: `POST ${base}?op=convert&name=clip.mov&format=mp4${keyParam} with the file as the body and a Content-Type header (application/octet-stream is fine)`,
						transcribe: `POST ${base}?op=transcribe&name=lecture.m4a${keyParam}`,
						ocr: `POST ${base}?op=ocr&name=scan.jpg${keyParam}`,
						tex: `POST ${base}?op=tex&name=paper.zip&main=paper.tex${keyParam} (a .tex file or a .zip project; engine=pdflatex|xelatex|lualatex)`,
						options: 'Optional &options=<URL-encoded JSON> with Studio settings, e.g. {"trim_start":5,"crf":28}',
						save: 'Add &save=1 to put the result in Drive (text for transcribe/OCR)',
						status: `GET ${base}?job=<id>${keyParam}`
					}
				},
				200,
				NO_STORE
			);
		}

		const job = await getJob(db, jobId, who.ownerId, who.key);
		if (url.searchParams.get('download') === '1') {
			if (job.status !== 'converted' || !job.output_r2_key) throw new KeyError('Not ready yet', 409);
			return await streamR2File(bucket, job.output_r2_key, job.output_filename || `converted_${job.filename}`, job.output_mime, request, true);
		}
		const online = job.op === 'tex' ? await runnerOnline(db, now) : await pcOnline(db, now);
		return jsonResponse({ ok: true, job: jobView(job, base, keyParam), pc_online: online }, 200, NO_STORE);
	} catch (err) {
		return fail(err);
	}
};

export const POST: RequestHandler = async ({ url, request, platform }) => {
	try {
		const db = getDriveDb(platform);
		const bucket = getDriveBucket(platform);
		if (!db || !bucket) throw new KeyError('Storage not available', 500);
		const now = Date.now();
		const who = await caller(request, url, platform, db, now);

		const length = Number(request.headers.get('content-length'));
		if (!request.body || !Number.isFinite(length) || length <= 0) throw new KeyError('Send the file as the request body (Content-Length required)', 411);
		if (length > who.maxBytes) throw new KeyError(`Too big: up to ${Math.round(who.maxBytes / (1024 * 1024))} MB`, 413);

		const op = (url.searchParams.get('op') || 'convert') as StudioOp;
		if (!STUDIO_OPS.includes(op)) throw new KeyError('op must be convert, transcribe, ocr or tex', 400);
		if (who.key && op === 'tex' && !who.key.can_tex) throw new KeyError('This key can’t compile TeX', 403);
		if (who.key && MEDIA_OPS.includes(op) && !who.key.can_convert) throw new KeyError('This key can only compile TeX', 403);
		if (op === 'tex' && length > TEX_MAX_BYTES) throw new KeyError(`TeX projects can be up to ${TEX_MAX_BYTES / (1024 * 1024)} MB`, 413);
		const name = (url.searchParams.get('name') || decodeURIComponent(request.headers.get('x-filename') || '') || 'upload').slice(0, 180);
		const mime = mimeFor(request.headers.get('content-type') || '', name);
		let extra: Record<string, unknown> = {};
		const rawOptions = url.searchParams.get('options');
		if (rawOptions) {
			try {
				const parsed = JSON.parse(rawOptions);
				if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) extra = parsed;
			} catch {
				throw new KeyError('options must be JSON', 400);
			}
		}
		const options =
			op === 'tex'
				? buildTexOptions(name, url.searchParams.get('main') || '', url.searchParams.get('engine') || '')
				: buildJobOptions(op, mime, name, url.searchParams.get('format') || '', extra);
		const save = url.searchParams.get('save') === '1' || url.searchParams.get('save') === 'true';
		const saveFolderId = await saveTarget(db, who.ownerId, who.key, save, (url.searchParams.get('folder_id') || '').trim());

		// TeX inputs are hashed into the job's signed ticket, so they're read whole (they're small).
		let body: ReadableStream | ArrayBuffer;
		if (op === 'tex') {
			body = await request.arrayBuffer();
			if (body.byteLength !== length) throw new KeyError('Body length didn’t match Content-Length', 400);
		} else {
			body = await request.arrayBuffer();
		}
		// Either name works (production has it as RIG_RUNNER_SECRET).
		const runnerSecret = getEnvVar(platform, 'RUNNER_SECRET') || getEnvVar(platform, 'RIG_RUNNER_SECRET');
		const id = await queueJob(db, bucket, { ownerId: who.ownerId, key: who.key, op, name, mime, options, saveFolderId, runnerSecret }, body, now);
		const keyParam = who.key ? `&key=${who.key.token}` : '';
		const online = op === 'tex' ? await runnerOnline(db, now) : await pcOnline(db, now);
		return jsonResponse(
			{
				ok: true,
				job: { id, status: 'queued', op, save_requested: saveFolderId !== null },
				status_url: `${url.origin}/studio/api?job=${id}${keyParam}`,
				pc_online: online,
				note: online
					? `Queued ${op === 'tex' ? 'on the rig' : "for the rig's GPU (the laptop relays it)"}. Poll status_url every few seconds.`
					: op === 'tex'
						? 'The rig runner is offline; the job runs when it comes back.'
						: "The laptop bridge is offline; the job runs on the rig once it's back."
			},
			202,
			NO_STORE
		);
	} catch (err) {
		return fail(err);
	}
};

/** `curl -T file URL` sends a PUT: same as POST. */
export const PUT: RequestHandler = (event) => POST(event);
