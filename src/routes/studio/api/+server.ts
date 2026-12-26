/**
 * Studio API: see lib/server/studio/api.ts.
 *
 *   POST ?op=convert|transcribe|ocr&name=&format=[&options=<json>][&save=1][&folder_id=]   raw file body
 *   POST ?op=tex&name=paper.zip[&main=paper.tex][&engine=pdflatex|xelatex|lualatex][&save=1]  (.tex or .zip)
 *        auth: Authorization: Bearer pk_… (owner) or ?key=<access key with Studio permission>
 *        &file=<id> instead of a body: a file already in Cosmo, of any size (owner only)
 *   GET  ?job=<id>                 status and progress; transcribe/OCR text comes inline when done
 *   DELETE ?job=<id>               cancel it
 *   GET  ?job=<id>&download=1      the converted file
 *   GET                            usage, rig status and what the caller may do
 */
import { basename, dirname } from 'node:path';
import type { RequestHandler } from '@sveltejs/kit';
import { resolveAuth } from '../../../lib/server/auth/auth.ts';
import { jsonResponse } from '../../../lib/server/platform/http.ts';
import { env, services } from '../../../lib/server/platform/services.ts';
import { KeyError, assertOpen, getKey, mimeFor, type KeyRow } from '../../../lib/server/cosmo/keys.ts';
import { COSMO_KEY } from '../../../lib/server/cosmo/tree.ts';
import { streamFile } from '../../../lib/server/platform/streamFile.ts';
import { cancelJob, runnerOnline } from '../../../lib/server/runner/queue.ts';
import { MEDIA_OPS, OWNER_MAX_BYTES, STUDIO_OPS, TEX_MAX_BYTES, buildJobOptions, buildTexOptions, getJob, jobView, saveTarget, type StudioOp } from '../../../lib/server/studio/api.ts';
import { queueJob } from '../../../lib/server/runner/jobs.ts';
import { texProject } from '../../../lib/server/studio/texProject.ts';

export const trailingSlash = 'ignore';

const NO_STORE = { 'Cache-Control': 'no-store' };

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
async function caller(request: Request, url: URL, db: Database, now: number): Promise<Caller> {
	const token = (url.searchParams.get('key') || request.headers.get('x-key') || '').trim();
	if (token) {
		const key = await getKey(db, token);
		if (!key.can_convert && !key.can_tex) throw new KeyError('This key can’t use Studio', 403);
		assertOpen(key, now);
		return { ownerId: key.owner_id, key, maxBytes: key.max_file_bytes };
	}
	const auth = await resolveAuth(request).catch(() => null);
	if (!auth?.isOwner) throw new KeyError('Sign in, send an API token (Authorization: Bearer pk_…), or add ?key=', 401);
	return { ownerId: auth.user.id, key: null, maxBytes: OWNER_MAX_BYTES };
}

const isOnline = (db: Database, op: string, now: number) => runnerOnline(db, op === 'tex' ? 'tex' : 'studio', now);

export const GET: RequestHandler = async ({ url, request }) => {
	try {
		const db = services().site;
		const bucket = services().files;
		if (!db || !bucket) throw new KeyError('Storage not available', 500);
		const now = Date.now();
		const who = await caller(request, url, db, now);
		const keyParam = who.key ? `&key=${who.key.token}` : '';
		const base = `${url.origin}/studio/api`;
		const jobId = (url.searchParams.get('job') || '').trim();

		if (!jobId) {
			return jsonResponse(
				{
					ok: true,
					runner_online: await runnerOnline(db, 'tex', now),
					studio_online: await runnerOnline(db, 'studio', now),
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
						...(who.key ? {} : { file: 'Add &file=<Cosmo file id> instead of a body to use a file that is already in Cosmo, however big' }),
						status: `GET ${base}?job=<id>${keyParam}`,
						cancel: `DELETE ${base}?job=<id>${keyParam} (send a Content-Type header, e.g. application/json)`
					}
				},
				200,
				NO_STORE
			);
		}

		const job = await getJob(db, jobId, who.ownerId, who.key);
		if (url.searchParams.get('download') === '1') {
			if (job.status !== 'converted' || !job.output_r2_key) throw new KeyError('Not ready yet', 409);
			return await streamFile(bucket, job.output_r2_key, job.output_filename || `converted_${job.filename}`, job.output_mime, request, true);
		}
		const online = await isOnline(db, job.op, now);
		return jsonResponse({ ok: true, job: jobView(job, base, keyParam), rig_online: online }, 200, NO_STORE);
	} catch (err) {
		return fail(err);
	}
};

export const POST: RequestHandler = async ({ url, request }) => {
	try {
		const db = services().site;
		const bucket = services().files;
		if (!db || !bucket) throw new KeyError('Storage not available', 500);
		const now = Date.now();
		const who = await caller(request, url, db, now);

		// A file that's in Cosmo already, instead of a body.
		const fileId = (url.searchParams.get('file') || '').trim();
		let inCosmo: { name: string; mime_type: string; path: string } | null = null;
		if (fileId) {
			if (who.key) throw new KeyError('Links can’t use files by id. Send the file itself', 403);
			const tree = services().cosmo;
			await tree?.sync(); // it may have been edited on disk a moment ago
			const row = await db.prepare('SELECT name, mime_type, r2_key FROM drive_files WHERE id = ? AND owner_id = ? AND trashed_at = 0').bind(fileId, who.ownerId).first<{ name: string; mime_type: string; r2_key: string }>();
			if (!tree || !row?.r2_key.startsWith(COSMO_KEY)) throw new KeyError('That file isn’t in Cosmo', 404);
			inCosmo = { name: row.name, mime_type: row.mime_type, path: tree.abs(row.r2_key.slice(COSMO_KEY.length)) };
		}
		const length = inCosmo ? 1 : Number(request.headers.get('content-length'));
		if ((!inCosmo && !request.body) || !Number.isFinite(length) || length <= 0) throw new KeyError('Send the file as the request body (Content-Length required)', 411);
		if (length > who.maxBytes) throw new KeyError(`Too big: up to ${Math.round(who.maxBytes / (1024 * 1024))} MB`, 413);

		const op = (url.searchParams.get('op') || 'convert') as StudioOp;
		if (!STUDIO_OPS.includes(op)) throw new KeyError('op must be convert, transcribe, ocr or tex', 400);
		if (who.key && op === 'tex' && !who.key.can_tex) throw new KeyError('This key can’t compile TeX', 403);
		if (who.key && MEDIA_OPS.includes(op) && !who.key.can_convert) throw new KeyError('This key can only compile TeX', 403);
		if (op === 'tex' && length > TEX_MAX_BYTES) throw new KeyError(`TeX projects can be up to ${TEX_MAX_BYTES / (1024 * 1024)} MB`, 413);
		// A document in Cosmo comes with its chapters and figures.
		const project = op === 'tex' && inCosmo ? await texProject(dirname(inCosmo.path), basename(inCosmo.path), TEX_MAX_BYTES).catch((err) => { throw new KeyError((err as Error).message, 400); }) : null;
		const name = (project ? inCosmo!.name.replace(/\.tex$/i, '.zip') : url.searchParams.get('name') || inCosmo?.name || decodeURIComponent(request.headers.get('x-filename') || '') || 'upload').slice(0, 180);
		const mime = inCosmo?.mime_type || mimeFor(request.headers.get('content-type') || '', name);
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
		const options: Record<string, unknown> =
			op === 'tex'
				? buildTexOptions(name, project ? inCosmo!.name : url.searchParams.get('main') || '', url.searchParams.get('engine') || '')
				: buildJobOptions(op, mime, name, url.searchParams.get('format') || '', extra);
		const save = url.searchParams.get('save') === '1' || url.searchParams.get('save') === 'true';
		const saveFolderId = await saveTarget(db, who.ownerId, who.key, save, (url.searchParams.get('folder_id') || '').trim());

		const body = project ?? (inCosmo ? { path: inCosmo.path } : await request.arrayBuffer());
		if (!inCosmo && body instanceof ArrayBuffer && body.byteLength !== length) throw new KeyError('Body length didn’t match Content-Length', 400);
		// Either name works (production has it as RIG_RUNNER_SECRET).
		const runnerSecret = env('RUNNER_SECRET') || env('RIG_RUNNER_SECRET');
		const id = await queueJob(db, bucket, { ownerId: who.ownerId, key: who.key, op, name, mime, options, saveFolderId, runnerSecret, cosmoFileId: inCosmo ? fileId : undefined }, body, now);
		const keyParam = who.key ? `&key=${who.key.token}` : '';
		const online = await isOnline(db, op, now);
		return jsonResponse(
			{
				ok: true,
				job: { id, status: 'queued', op, save_requested: saveFolderId !== null },
				status_url: `${url.origin}/studio/api?job=${id}${keyParam}`,
				rig_online: online,
				note: online ? 'Queued on the rig. Poll status_url every few seconds.' : 'The rig isn’t taking these jobs right now (it’s off, or its GPU is taken); the job runs when it’s back.'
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

export const DELETE: RequestHandler = async ({ url, request }) => {
	try {
		const db = services().site;
		const now = Date.now();
		const who = await caller(request, url, db, now);
		const job = await getJob(db, (url.searchParams.get('job') || '').trim(), who.ownerId, who.key);
		return jsonResponse({ ok: true, cancelled: await cancelJob(db, job.id, now) }, 200, NO_STORE);
	} catch (err) {
		return fail(err);
	}
};
