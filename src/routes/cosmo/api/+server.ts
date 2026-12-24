import { Readable } from 'node:stream';
import { COSMO_KEY } from '../../../lib/server/node/cosmoTree.ts';
import { cosmoZip } from '../../../lib/server/cosmoZip.ts';
import { zipStream } from '../../../lib/server/node/zipStream.ts';
import { disposition } from '../../../lib/server/rigFiles.ts';
import type { RequestHandler } from '@sveltejs/kit';
import { requireOwner, resolveAuth } from '../../../lib/server/auth.ts';
import { canonicalAction, studioHeader } from '../../../lib/server/studioJobs.ts';
import { driveRoom } from '../../../lib/server/driveRoom.ts';
import { OWNER_UPLOAD, completeOwnerUpload, startOwnerUpload } from '../../../lib/server/ownerUploads.ts';
import { streamR2File } from '../../../lib/server/r2Stream.ts';
import { folderContents } from '../../../lib/server/folderContents.ts';
import { pageJob, queueJob, saveJobResult } from '../../../lib/server/studioApi.ts';
import { cancelJob, claimJob, cleanRunnerName, completeJob, failJob, reportProgress, runnerOnline, storeOutput } from '../../../lib/server/runnerQueue.ts';
import { getVapidKeys, notifyOwner, savePushSubscription } from '../../../lib/server/webPush.ts';
import {
	KeyError,
	UPLOAD_PART_BYTES,
	abortUpload,
	createKey,
	deleteKeysForTarget,
	listKeys,
	parseKeyOptions,
	revokeKey,
	updateKey,
	uploadPart,
	viewKeysByTarget,
	type MultipartBucket
} from '../../../lib/server/driveKeys.ts';
import {
	API_CORS_HEADERS,
	getDriveBucket,
	getCosmoTree,
	getDriveDb,
	getEnvVar,
	jsonResponse,
	randomHex,
	sha256Hex
} from '../../../lib/server/cf.ts';

export const trailingSlash = 'ignore';


const HEARTBEAT_WRITE_MS = 20_000;

async function getDeviceState(db: D1Database): Promise<Record<string, string>> {
	const { results } = await db
		.prepare('SELECT key, value, updated_at FROM device_state')
		.all<{ key: string; value: string; updated_at: number }>();
	const map: Record<string, string> = {};
	for (const r of results || []) {
		map[r.key] = r.value;
		map[`${r.key}_updated_at`] = String(r.updated_at || 0);
	}
	return map;
}

async function setDeviceKey(db: D1Database, key: string, value: string, now: number): Promise<void> {
	await db
		.prepare(
			`INSERT INTO device_state (key, value, updated_at) VALUES (?, ?, ?)
			 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
		)
		.bind(key, value, now)
		.run();
}

function buildDeviceSummary(dev: Record<string, string>, now: number, includeClipboard: boolean) {
	const lastHb = Number(dev.last_heartbeat || 0);
	const base = {
		online: now - lastHb < 45_000,
		last_heartbeat: lastHb,
		tunnel_url: dev.tunnel_url || '',
		gpu_status: dev.gpu_status || 'RTX A2000 8GB',
		hostname: dev.hostname || 'ryan-nixos'
	};
	if (!includeClipboard) return base;
	return {
		...base,
		shared_clipboard: dev.shared_clipboard || '',
		clipboard_source: dev.clipboard_source || '',
		clipboard_updated_at: Number(dev.shared_clipboard_updated_at || 0)
	};
}

function sanitizeName(raw: string, fallback = 'Untitled'): string {
	const clean = raw
		.replace(/[\x00-\x1f/\\]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 180);
	return clean || fallback;
}

async function buildBreadcrumbs(
	db: D1Database,
	ownerId: string,
	folderId: string
): Promise<Array<{ id: string; name: string }>> {
	const crumbs: Array<{ id: string; name: string }> = [];
	let cur = folderId;
	const seen = new Set<string>();
	while (cur && !seen.has(cur) && crumbs.length < 16) {
		seen.add(cur);
		const row = await db
			.prepare('SELECT id, parent_id, name FROM drive_folders WHERE id = ? AND owner_id = ?')
			.bind(cur, ownerId)
			.first<{ id: string; parent_id: string; name: string }>();
		if (!row) break;
		crumbs.unshift({ id: row.id, name: row.name });
		cur = row.parent_id;
	}
	return crumbs;
}

async function isFolderDescendant(
	db: D1Database,
	ownerId: string,
	folderId: string,
	possibleAncestorId: string
): Promise<boolean> {
	if (!folderId || !possibleAncestorId) return false;
	if (folderId === possibleAncestorId) return true;
	let cur = folderId;
	const seen = new Set<string>();
	while (cur && !seen.has(cur)) {
		seen.add(cur);
		const row = await db
			.prepare('SELECT parent_id FROM drive_folders WHERE id = ? AND owner_id = ?')
			.bind(cur, ownerId)
			.first<{ parent_id: string }>();
		if (!row || !row.parent_id) return false;
		if (row.parent_id === possibleAncestorId) return true;
		cur = row.parent_id;
	}
	return false;
}

async function collectFolderTreeIds(
	db: D1Database,
	ownerId: string,
	rootFolderId: string
): Promise<string[]> {
	// UNION (not UNION ALL) stops at a loop.
	const res = await db
		.prepare(
			`WITH RECURSIVE t(id) AS (
			   SELECT ?1 UNION SELECT f.id FROM drive_folders f JOIN t ON f.parent_id = t.id WHERE f.owner_id = ?2
			 ) SELECT id FROM t`
		)
		.bind(rootFolderId, ownerId)
		.all<{ id: string }>();
	return res.results.map((r) => r.id);
}

async function ensureNamedFolder(
	db: D1Database,
	ownerId: string,
	name: string,
	parentId = ''
): Promise<string> {
	const existing = await db
		.prepare(
			'SELECT id FROM drive_folders WHERE owner_id = ? AND parent_id = ? AND LOWER(name) = LOWER(?) AND trashed_at = 0 LIMIT 1'
		)
		.bind(ownerId, parentId, name)
		.first<{ id: string }>();
	if (existing) return existing.id;
	const now = Date.now();
	const id = `fld_${now.toString(36)}_${randomHex(4)}`;
	await db
		.prepare(
			`INSERT INTO drive_folders (id, parent_id, owner_id, name, color, starred, trashed_at, created_at, updated_at)
			 VALUES (?, ?, ?, ?, '', 0, 0, ?, ?)`
		)
		.bind(id, parentId, ownerId, name, now, now)
		.run();
	return id;
}

export const OPTIONS: RequestHandler = async () => {
	return new Response(null, { status: 204, headers: API_CORS_HEADERS });
};

export const GET: RequestHandler = async ({ url, request, platform }) => {
	const db = getDriveDb(platform);
	if (!db) {
		return jsonResponse({ ok: false, error: 'DRIVE_DB binding not available' }, 500);
	}

	const action = canonicalAction(url.searchParams.get('action') || 'list');
	const now = Date.now();

	// ---- Public PC availability check (used by /studio status pill) ----
	// The PC's direct tunnel address is only for the owner: GPU jobs are owner-only.
	if (action === 'device_status' || action === 'state') {
		const dev = await getDeviceState(db);
		const device = buildDeviceSummary(dev, now, false);
		const auth = await resolveAuth(request, platform).catch(() => null);
		if (!auth?.isOwner) device.tunnel_url = '';
		return jsonResponse({ ok: true, now, device, rig: { online: await runnerOnline(db, 'studio', now) } });
	}

	// ---- Public Studio GPU job poll & download (scoped by unguessable job ID) ----
	if (action === 'studio_job') {
		const id = (url.searchParams.get('id') || '').trim();
		const job = await db
			.prepare(
				'SELECT id, filename, mime_type, output_filename, output_mime, status, summary_json, created_at, updated_at FROM studio_jobs WHERE id = ?'
			)
			.bind(id)
			.first<Record<string, unknown>>();
		if (!job) return jsonResponse({ ok: false, error: 'Studio job not found' }, 404);
		return jsonResponse({ ok: true, job });
	}

	if (action === 'studio_download') {
		const bucket = getDriveBucket(platform);
		if (!bucket) return jsonResponse({ ok: false, error: 'DRIVE_BUCKET binding not available' }, 500);
		const id = (url.searchParams.get('id') || '').trim();
		const part = url.searchParams.get('part') === 'input' ? 'input' : 'output';
		if (part === 'input') {
			const guard = await requireOwner(request, platform);
			if (!guard.ok) return guard.response;
		}
		const job = await db
			.prepare('SELECT filename, mime_type, input_r2_key, output_r2_key, output_filename, output_mime FROM studio_jobs WHERE id = ?')
			.bind(id)
			.first<{
				filename: string;
				mime_type: string;
				input_r2_key: string;
				output_r2_key: string;
				output_filename: string;
				output_mime: string;
			}>();
		if (!job) return jsonResponse({ ok: false, error: 'Studio job not found' }, 404);
		const key = part === 'input' ? job.input_r2_key : job.output_r2_key;
		const fname = part === 'input' ? job.filename : job.output_filename || `converted_${job.filename}`;
		const mime = part === 'input' ? job.mime_type : job.output_mime || 'application/octet-stream';
		if (!key) return jsonResponse({ ok: false, error: 'Studio output not ready' }, 404);
		return await streamR2File(bucket, key, fname, mime, request, url.searchParams.get('download') === '1');
	}

	// ============ ALL PRIVATE DRIVE OPERATIONS REQUIRE OWNER AUTH ============
	const guard = await requireOwner(request, platform);
	if (!guard.ok) return guard.response;
	const ownerId = guard.auth.user.id;
	const tree = getCosmoTree(platform);

	if (action === 'download') {
		const bucket = getDriveBucket(platform);
		if (!bucket) return jsonResponse({ ok: false, error: 'DRIVE_BUCKET binding not available' }, 500);
		const id = (url.searchParams.get('id') || '').trim();
		const asAttach = url.searchParams.get('download') === '1';
		const find = () =>
			db
				.prepare('SELECT id, name, mime_type, r2_key FROM drive_files WHERE id = ? AND owner_id = ?')
				.bind(id, ownerId)
				.first<{ id: string; name: string; mime_type: string; r2_key: string }>();
		let fileRow = await find();
		// Moved or renamed on disk since the last look.
		if (tree && fileRow && !(await bucket.head(fileRow.r2_key))) {
			await tree.sync();
			fileRow = await find();
		}
		if (!fileRow) return jsonResponse({ ok: false, error: 'File not found' }, 404);
		return await streamR2File(bucket, fileRow.r2_key, fileRow.name, fileRow.mime_type, request, asAttach);
	}

	if (action === 'keys') {
		return jsonResponse({ ok: true, keys: await listKeys(db, ownerId, now) });
	}

	// Which folder a file is in, for an address that names only the file.
	if (action === 'locate') {
		const row = await db.prepare('SELECT folder_id FROM drive_files WHERE id = ? AND owner_id = ? AND trashed_at = 0').bind((url.searchParams.get('id') || '').trim(), ownerId).first<{ folder_id: string }>();
		return row ? jsonResponse({ ok: true, folder_id: row.folder_id }) : jsonResponse({ ok: false, error: 'That file isn’t in Cosmo any more' }, 404);
	}

	// Several files, or whole folders: ?action=zip&id=...&id=...
	if (action === 'zip') {
		const ids = url.searchParams.getAll('id').filter(Boolean);
		if (!tree || !ids.length) return jsonResponse({ ok: false, error: 'Pick something to download' }, 400);
		await tree.sync();
		const only = ids.length === 1 && ids[0].startsWith('fld_') ? await db.prepare('SELECT name FROM drive_folders WHERE id = ? AND owner_id = ?').bind(ids[0], ownerId).first<{ name: string }>() : null;
		const body = Readable.toWeb(Readable.from(zipStream(cosmoZip(db, tree, ids)), { objectMode: false })) as unknown as ReadableStream;
		return new Response(body, {
			headers: { 'Content-Type': 'application/zip', 'Content-Disposition': disposition('attachment', `${only?.name ?? 'Cosmo files'}.zip`), 'Cache-Control': 'private, no-store' }
		});
	}

	// Files with no extracted text yet; the client decides which ones it can index.
	if (action === 'unindexed') {
		const res = await db
			.prepare(
				`SELECT f.id, f.name, f.mime_type, f.size_bytes, f.folder_id
				 FROM drive_files f LEFT JOIN drive_file_text t ON t.file_id = f.id
				 WHERE f.owner_id = ? AND f.trashed_at = 0 AND t.file_id IS NULL
				 ORDER BY f.updated_at DESC LIMIT 2000`
			)
			.bind(ownerId)
			.all<Record<string, unknown>>();
		return jsonResponse({ ok: true, files: res.results || [] });
	}

	if (action === 'studio_pending') {
		const res = await db
			// Signed jobs (tex) belong to the rig runner, not this poller.
			.prepare("SELECT * FROM studio_jobs WHERE status = 'queued' AND ticket = '' ORDER BY created_at ASC LIMIT 10")
			.all();
		return jsonResponse({ ok: true, jobs: res.results || [] });
	}

	// Default action: 'list' (My Drive, Recent, Starred, Trash, or Search)
	const view = url.searchParams.get('view') || 'drive';
	const folderId = (url.searchParams.get('folder_id') || '').trim();
	const q = (url.searchParams.get('q') || '').trim();
	await tree?.sync({ folderId });
	const sort = url.searchParams.get('sort') || 'updated';

	const orderSql =
		sort === 'name'
			? 'LOWER(name) ASC'
			: sort === 'size'
				? 'size_bytes DESC, updated_at DESC'
				: 'updated_at DESC';

	let folders: Record<string, unknown>[] = [];
	let files: Record<string, unknown>[] = [];
	let breadcrumbs: Array<{ id: string; name: string }> = [];

	if (q) {
		const like = `%${q.toLowerCase()}%`;
		// Same order as orderSql, qualified: drive_file_text also has updated_at.
		const searchOrderSql =
			sort === 'name'
				? 'LOWER(f.name) ASC'
				: sort === 'size'
					? 'f.size_bytes DESC, f.updated_at DESC'
					: 'f.updated_at DESC';
		const [fRes, fiRes] = await Promise.all([
			db
				.prepare(
					`SELECT * FROM drive_folders WHERE owner_id = ? AND trashed_at = 0 AND LOWER(name) LIKE ? ORDER BY LOWER(name) ASC LIMIT 60`
				)
				.bind(ownerId, like)
				.all<Record<string, unknown>>(),
			// Also matches text extracted in the browser (OCR / PDF / transcripts), with a snippet around the hit.
			db
				.prepare(
					`SELECT f.*,
					   CASE WHEN t.text IS NOT NULL AND instr(LOWER(t.text), ?) > 0
					        THEN substr(t.text, max(1, instr(LOWER(t.text), ?) - 60), 180) ELSE '' END AS match_snippet,
					   COALESCE(t.source, '') AS text_source
					 FROM drive_files f LEFT JOIN drive_file_text t ON t.file_id = f.id
					 WHERE f.owner_id = ? AND f.trashed_at = 0
					   AND (LOWER(f.name) LIKE ? OR LOWER(f.description) LIKE ? OR LOWER(f.mime_type) LIKE ? OR LOWER(t.text) LIKE ?)
					 ORDER BY ${searchOrderSql} LIMIT 120`
				)
				.bind(q.toLowerCase(), q.toLowerCase(), ownerId, like, like, like, like)
				.all<Record<string, unknown>>()
		]);
		folders = fRes.results || [];
		files = fiRes.results || [];
	} else if (view === 'recent') {
		const fiRes = await db
			.prepare(
				'SELECT * FROM drive_files WHERE owner_id = ? AND trashed_at = 0 ORDER BY updated_at DESC LIMIT 80'
			)
			.bind(ownerId)
			.all<Record<string, unknown>>();
		files = fiRes.results || [];
	} else if (view === 'starred') {
		const [fRes, fiRes] = await Promise.all([
			db
				.prepare(
					'SELECT * FROM drive_folders WHERE owner_id = ? AND trashed_at = 0 AND starred = 1 ORDER BY LOWER(name) ASC'
				)
				.bind(ownerId)
				.all<Record<string, unknown>>(),
			db
				.prepare(
					`SELECT * FROM drive_files WHERE owner_id = ? AND trashed_at = 0 AND starred = 1 ORDER BY ${orderSql}`
				)
				.bind(ownerId)
				.all<Record<string, unknown>>()
		]);
		folders = fRes.results || [];
		files = fiRes.results || [];
	} else if (view === 'trash') {
		const [fRes, fiRes] = await Promise.all([
			db
				.prepare(
					'SELECT * FROM drive_folders WHERE owner_id = ? AND trashed_at > 0 ORDER BY trashed_at DESC'
				)
				.bind(ownerId)
				.all<Record<string, unknown>>(),
			db
				.prepare(
					'SELECT * FROM drive_files WHERE owner_id = ? AND trashed_at > 0 ORDER BY trashed_at DESC'
				)
				.bind(ownerId)
				.all<Record<string, unknown>>()
		]);
		folders = fRes.results || [];
		files = fiRes.results || [];
	} else {
		breadcrumbs = folderId ? await buildBreadcrumbs(db, ownerId, folderId) : [];
		const [fRes, fiRes] = await Promise.all([
			db
				.prepare(
					'SELECT * FROM drive_folders WHERE owner_id = ? AND parent_id = ? AND trashed_at = 0 ORDER BY LOWER(name) ASC'
				)
				.bind(ownerId, folderId)
				.all<Record<string, unknown>>(),
			db
				.prepare(
					`SELECT * FROM drive_files WHERE owner_id = ? AND folder_id = ? AND trashed_at = 0 ORDER BY ${orderSql}`
				)
				.bind(ownerId, folderId)
				.all<Record<string, unknown>>()
		]);
		folders = fRes.results || [];
		files = fiRes.results || [];
	}

	const [allFoldersRes, activeShareByTarget, statsRow, trashRow, dev] = await Promise.all([
		db
			.prepare(
				'SELECT id, parent_id, name, color FROM drive_folders WHERE owner_id = ? AND trashed_at = 0 ORDER BY LOWER(name) ASC'
			)
			.bind(ownerId)
			.all<{ id: string; parent_id: string; name: string; color: string }>(),
		viewKeysByTarget(db, ownerId, now),
		db
			.prepare(
				'SELECT COALESCE(SUM(size_bytes), 0) AS used_bytes, COUNT(*) AS file_count FROM drive_files WHERE owner_id = ? AND trashed_at = 0'
			)
			.bind(ownerId)
			.first<{ used_bytes: number; file_count: number }>(),
		db
			.prepare('SELECT COUNT(*) AS cnt FROM drive_files WHERE owner_id = ? AND trashed_at > 0')
			.bind(ownerId)
			.first<{ cnt: number }>(),
		getDeviceState(db)
	]);

	// What each folder holds (direct children; subfolders count as items). Not for the trash view.
	const contents = view === 'trash' ? new Map() : await folderContents(db, ownerId, folders.map((f) => String(f.id)));
	const enrichedFolders = folders.map((f) => ({
		...f,
		share_token: activeShareByTarget.get(`folder:${f.id}`) || '',
		contents: contents.get(String(f.id)) || null
	}));
	const enrichedFiles = files.map((f) => ({
		...f,
		share_token: activeShareByTarget.get(`file:${f.id}`) || ''
	}));

	const storageBucket = getDriveBucket(platform);
	return jsonResponse({
		ok: true,
		now,
		view,
		folder_id: folderId,
		breadcrumbs,
		// Active share link of the folder being viewed, for the toolbar's Share button.
		folder_share_token: folderId ? activeShareByTarget.get(`folder:${folderId}`) || '' : '',
		folders: enrichedFolders,
		files: enrichedFiles,
		all_folders: allFoldersRes.results || [],
		storage: {
			used_bytes: Number(statsRow?.used_bytes || 0),
			file_count: Number(statsRow?.file_count || 0),
			folder_count: (allFoldersRes.results || []).length,
			trash_count: Number(trashRow?.cnt || 0),
			quota_bytes: Number(statsRow?.used_bytes || 0) + (storageBucket ? await driveRoom(storageBucket) : 0) // what the drive can grow to
		},
		device: buildDeviceSummary(dev, now, true)
	});
};

/** Actions that rename, move or remove things: nothing else may touch the folder meanwhile. */
const TREE_ACTIONS = new Set(['create_folder', 'rename', 'move', 'trash', 'restore', 'delete_forever', 'empty_trash']);

export const POST: RequestHandler = async (event) => {
	const tree = getCosmoTree(event.platform);
	const json = (event.request.headers.get('content-type') || '').toLowerCase().includes('application/json');
	// The server takes requests of gigabytes, for results from the rig. Nothing sent here needs that.
	const size = Number(event.request.headers.get('content-length') || 0);
	if (size > (json ? 20 : 1024) * 1024 ** 2) {
		return jsonResponse({ ok: false, error: 'Too big for one request. Send it in parts (upload_start), or put it in Cosmo’s folder (~/Cosmo on the laptop)' }, 413);
	}
	const action = json ? String(((await event.request.clone().json().catch(() => ({}))) as { action?: unknown }).action ?? '') : '';
	if (tree && TREE_ACTIONS.has(action)) return tree.change(async () => post(event));
	const res = await post(event);
	// Uploads and saved Studio results wait as blobs until this moves them into the folder.
	if (tree && res.ok && (!json || action === 'runner_complete')) await tree.sync();
	return res;
};

const post: RequestHandler = async ({ request, platform }) => {
	const db = getDriveDb(platform);
	if (!db) {
		return jsonResponse({ ok: false, error: 'DRIVE_DB binding not available' }, 500);
	}
	const now = Date.now();
	const contentType = (request.headers.get('content-type') || '').toLowerCase();

	// ============ ALL PRIVATE DRIVE MUTATIONS REQUIRE OWNER AUTH ============
	const guard = await requireOwner(request, platform);
	if (!guard.ok) return guard.response;
	const ownerId = guard.auth.user.id;

	// Uploads (anything that isn't a JSON action) must leave the disk its reserve.
	if (!contentType.includes('application/json')) {
		const bucket = getDriveBucket(platform);
		if (bucket && Number(request.headers.get('content-length') || 0) > (await driveRoom(bucket))) {
			return jsonResponse({ ok: false, error: 'Cosmo’s disk is full' }, 507);
		}
	}

	// Studio PC-GPU job: owner only (the PC's poller runs these files through ffmpeg / Whisper).
	if (studioHeader(request.headers, 'job') === '1') {
		const bucket = getDriveBucket(platform);
		if (!bucket) return jsonResponse({ ok: false, error: 'DRIVE_BUCKET binding not available' }, 500);
		const fname = sanitizeName(decodeURIComponent(request.headers.get('x-filename') || `studio_${now}.bin`));
		const mime = contentType.split(';')[0].trim() || 'application/octet-stream';
		let raw: Record<string, unknown> = {};
		try {
			raw = JSON.parse(decodeURIComponent(studioHeader(request.headers, 'options') || '{}'));
		} catch {
			return jsonResponse({ ok: false, error: 'The settings didn’t arrive in one piece' }, 400);
		}
		let id: string;
		try {
			const { op, options } = pageJob(mime, fname, raw);
			// A file that's in Cosmo already is read from its folder, whatever its size.
			const cosmoId = (studioHeader(request.headers, 'file') || '').trim();
			const inCosmo = cosmoId ? await db.prepare('SELECT r2_key FROM drive_files WHERE id = ? AND owner_id = ? AND trashed_at = 0').bind(cosmoId, ownerId).first<{ r2_key: string }>() : null;
			const tree = getCosmoTree(platform);
			if (cosmoId && (!tree || !inCosmo?.r2_key.startsWith(COSMO_KEY))) throw new KeyError('That file isn’t in Cosmo any more', 404);
			const from = inCosmo ? { path: tree!.abs(inCosmo.r2_key.slice(COSMO_KEY.length)) } : await request.arrayBuffer();
			const runnerSecret = getEnvVar(platform, 'RUNNER_SECRET') || getEnvVar(platform, 'RIG_RUNNER_SECRET');
			id = await queueJob(db, bucket, { ownerId, key: null, op, name: fname, mime, options, saveFolderId: null, runnerSecret, cosmoFileId: cosmoId || undefined }, from, now);
		} catch (err) {
			if (err instanceof KeyError) return jsonResponse({ ok: false, error: err.message }, err.status);
			throw err;
		}
		return jsonResponse({ ok: true, id, status: 'queued' });
	}

	// ---- Direct multipart/form-data file upload into R2 ----
	if (contentType.includes('multipart/form-data')) {
		const bucket = getDriveBucket(platform);
		if (!bucket) return jsonResponse({ ok: false, error: 'DRIVE_BUCKET binding not available' }, 500);
		const form = await request.formData();

		// Studio job output upload from the ryan-nixos daemon
		if (canonicalAction(String(form.get('action') || '')) === 'studio_upload_output') {
			const jobId = String(form.get('job_id') || '').trim();
			const outFile = form.get('file');
			const summaryJson = String(form.get('summary_json') || '{}');
			if (!jobId || !(outFile instanceof File)) {
				return jsonResponse({ ok: false, error: 'job_id and file required' }, 400);
			}
			const outKey = `studio-jobs/${jobId}/out`;
			const outBytes = await outFile.arrayBuffer();
			await bucket.put(outKey, outBytes, {
				httpMetadata: { contentType: outFile.type || 'application/octet-stream' }
			});
			await db
				.prepare(
					`UPDATE studio_jobs
					 SET output_r2_key = ?, output_filename = ?, output_mime = ?, status = 'converted', summary_json = ?, updated_at = ?
					 WHERE id = ? AND ticket = ''`
				)
				.bind(outKey, outFile.name, outFile.type || 'application/octet-stream', summaryJson, now, jobId)
				.run();
			// Studio API jobs that asked to save their result into Drive.
			const saved = await saveJobResult(db, bucket, jobId, { key: outKey, size: outBytes.byteLength, name: outFile.name, mime: outFile.type }, now).catch((err) => {
				console.error('studio save failed', err);
				return null;
			});
			return jsonResponse({ ok: true, id: jobId, status: 'converted', saved_file_id: saved?.savedFileId || '' });
		}

		const files = form.getAll('file').filter((f): f is File => f instanceof File);
		if (files.length === 0) {
			return jsonResponse({ ok: false, error: 'No files provided in form upload' }, 400);
		}
		let folderId = String(form.get('folder_id') || '').trim();
		const folderName = String(form.get('folder_name') || '').trim();
		const sourceDevice = String(form.get('source_device') || 'web').slice(0, 40);
		const description = String(form.get('description') || '').slice(0, 500);

		if (!folderId && folderName) {
			folderId = await ensureNamedFolder(db, ownerId, sanitizeName(folderName));
		}

		const created: Array<Record<string, unknown>> = [];
		for (const f of files) {
			const id = `fil_${now.toString(36)}_${randomHex(5)}`;
			const cleanName = sanitizeName(f.name, `file_${now}`);
			const mime = f.type || 'application/octet-stream';
			const r2Key = `drive/${ownerId}/${id}`;
			const buf = await f.arrayBuffer();
			const hash = buf.byteLength <= 15 * 1024 * 1024 ? await sha256Hex(buf) : '';
			await bucket.put(r2Key, buf, { httpMetadata: { contentType: mime } });
			await db
				.prepare(
					`INSERT INTO drive_files
					 (id, folder_id, owner_id, name, mime_type, size_bytes, r2_key, sha256, starred, description, source_device, trashed_at, created_at, updated_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, ?)`
				)
				.bind(id, folderId, ownerId, cleanName, mime, buf.byteLength, r2Key, hash, description, sourceDevice, now, now)
				.run();
			created.push({ id, name: cleanName, mime_type: mime, size_bytes: buf.byteLength, folder_id: folderId });
		}
		return jsonResponse({ ok: true, files: created, id: created[0]?.id });
	}

	// ---- Direct raw binary stream upload into R2 (supports large files & CLI / Hyprland shortcuts) ----
	if (!contentType.includes('application/json')) {
		const bucket = getDriveBucket(platform);
		if (!bucket) return jsonResponse({ ok: false, error: 'DRIVE_BUCKET binding not available' }, 500);
		const rawName = decodeURIComponent(request.headers.get('x-filename') || `upload_${now}.bin`);
		const cleanName = sanitizeName(rawName, `upload_${now}.bin`);
		let folderId = (request.headers.get('x-folder-id') || '').trim();
		const folderName = decodeURIComponent(request.headers.get('x-folder-name') || '').trim();
		const description = decodeURIComponent(request.headers.get('x-note-text') || '').slice(0, 500);
		const sourceDevice = (request.headers.get('x-source-device') || 'cli').slice(0, 40);
		const mime = contentType.split(';')[0].trim() || 'application/octet-stream';

		// X-Replace-Id: new contents for an existing file. It keeps its id, name, folder, star,
		// description and share links (the `cosmo` CLI's put/write update files this way).
		const replaceId = (request.headers.get('x-replace-id') || '').trim();
		if (replaceId) {
			const existing = await db
				.prepare('SELECT id, name, folder_id, r2_key FROM drive_files WHERE id = ? AND owner_id = ? AND trashed_at = 0')
				.bind(replaceId, ownerId)
				.first<{ id: string; name: string; folder_id: string; r2_key: string }>();
			if (!existing) return jsonResponse({ ok: false, error: 'File to replace not found' }, 404);
			const buf = await request.arrayBuffer();
			const hash = buf.byteLength <= 15 * 1024 * 1024 ? await sha256Hex(buf) : '';
			await bucket.put(existing.r2_key, buf, { httpMetadata: { contentType: mime } });
			await db.batch([
				db
					.prepare('UPDATE drive_files SET mime_type = ?, size_bytes = ?, sha256 = ?, source_device = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
					.bind(mime, buf.byteLength, hash, sourceDevice, now, existing.id, ownerId),
				// The old extracted text (OCR, PDF, transcript) no longer matches; the browser re-indexes it.
				db.prepare('DELETE FROM drive_file_text WHERE file_id = ?').bind(existing.id)
			]);
			return jsonResponse({ ok: true, id: existing.id, name: existing.name, size_bytes: buf.byteLength, folder_id: existing.folder_id, replaced: true });
		}

		if (!folderId && folderName) {
			folderId = await ensureNamedFolder(db, ownerId, sanitizeName(folderName));
		}

		const id = `fil_${now.toString(36)}_${randomHex(5)}`;
		const r2Key = `drive/${ownerId}/${id}`;
		const buf = await request.arrayBuffer();
		const hash = buf.byteLength <= 15 * 1024 * 1024 ? await sha256Hex(buf) : '';
		await bucket.put(r2Key, buf, { httpMetadata: { contentType: mime } });
		await db
			.prepare(
				`INSERT INTO drive_files
				 (id, folder_id, owner_id, name, mime_type, size_bytes, r2_key, sha256, starred, description, source_device, trashed_at, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, ?)`
			)
			.bind(id, folderId, ownerId, cleanName, mime, buf.byteLength, r2Key, hash, description, sourceDevice, now, now)
			.run();

		return jsonResponse({ ok: true, id, name: cleanName, size_bytes: buf.byteLength, folder_id: folderId });
	}

	const body = (await request.json()) as Record<string, any>;
	const action = canonicalAction(String(body.action || ''));

	// An empty folder id means all of My Drive, which none of these may be aimed at.
	if (['rename', 'move', 'star', 'trash', 'restore', 'delete_forever'].includes(action) && !String(body.id || '').trim()) {
		return jsonResponse({ ok: false, error: 'Missing id' }, 400);
	}

	// ---- Big files in parts: upload_start, a PUT per part, upload_complete ----
	if (action === 'upload_start' || action === 'upload_complete' || action === 'upload_abort') {
		const bucket = getDriveBucket(platform) as unknown as MultipartBucket | undefined;
		if (!bucket) return jsonResponse({ ok: false, error: 'DRIVE_BUCKET binding not available' }, 500);
		const fileId = String(body.file_id || '');
		try {
			if (action === 'upload_start') {
				return jsonResponse({ ok: true, ...(await startOwnerUpload(db, bucket, ownerId, { name: sanitizeName(String(body.name || ''), `upload_${now}`), mime: String(body.mime || ''), size: Number(body.size) }, now)) });
			}
			if (action === 'upload_abort') {
				await abortUpload(db, bucket, OWNER_UPLOAD, fileId);
				return jsonResponse({ ok: true });
			}
			const tree = getCosmoTree(platform);
			const parts = Array.isArray(body.parts) ? body.parts : [];
			const file = await completeOwnerUpload(db, bucket, ownerId, fileId, String(body.folder_id || ''), parts, now, tree ? (fn) => tree.change(fn) : undefined);
			return jsonResponse({ ok: true, file });
		} catch (err) {
			if (err instanceof KeyError) return jsonResponse({ ok: false, error: err.message }, err.status);
			throw err;
		}
	}

	// ---- Laptop heartbeat + shared clipboard ----
	if (action === 'heartbeat') {
		// The laptop sends this every ~9 s. Writing four rows each time was ~37k of the free
		// 100k rows written/day, so write only values that changed, and refresh last_heartbeat
		// at most every 20 s (the site calls the PC offline after 45 s).
		const before = await getDeviceState(db);
		const wanted: Record<string, string> = {};
		if (typeof body.tunnel_url === 'string') wanted.tunnel_url = body.tunnel_url;
		if (typeof body.gpu_status === 'string') wanted.gpu_status = body.gpu_status;
		if (typeof body.hostname === 'string') wanted.hostname = body.hostname;
		if (now - Number(before.last_heartbeat || 0) >= HEARTBEAT_WRITE_MS) wanted.last_heartbeat = String(now);
		for (const [key, value] of Object.entries(wanted)) {
			if (before[key] !== value) await setDeviceKey(db, key, value, now);
		}

		const [dev, pendingStudio] = await Promise.all([
			Promise.resolve(before),
			// Signed jobs (tex) belong to the rig runner; the old poller must not see them.
			db.prepare("SELECT * FROM studio_jobs WHERE status = 'queued' AND ticket = '' ORDER BY created_at ASC LIMIT 10").all()
		]);
		return jsonResponse({
			ok: true,
			now,
			pending_studio_jobs: pendingStudio.results || [],
			// Legacy key for the ryan-nixos poller.
			pending_media_jobs: pendingStudio.results || [],
			shared_clipboard: dev.shared_clipboard || '',
			clipboard_source: dev.clipboard_source || '',
			clipboard_updated_at: Number(dev.shared_clipboard_updated_at || 0)
		});
	}

	if (action === 'clipboard') {
		const text = String(body.text || '');
		const source = String(body.source || 'web_device').slice(0, 40);
		await setDeviceKey(db, 'shared_clipboard', text, now);
		await setDeviceKey(db, 'clipboard_source', source, now);
		return jsonResponse({ ok: true, shared_clipboard: text, clipboard_source: source, updated_at: now });
	}

	// ---- Rig runner (separate repo): claim a signed job / report a failure ----
	if (action === 'runner_claim') {
		const types = Array.isArray(body.types) ? body.types.map((t: unknown) => String(t)) : [];
		const claimed = await claimJob(db, cleanRunnerName(body.runner), types, now);
		if (!claimed) return jsonResponse({ ok: true, job: null });
		return jsonResponse({
			ok: true,
			...claimed,
			input_url: `/cosmo/api?action=studio_download&id=${encodeURIComponent(claimed.job.id)}&part=input`
		});
	}

	if (action === 'runner_complete') {
		try {
			const summary = body.summary && typeof body.summary === 'object' ? (body.summary as Record<string, unknown>) : {};
			const saved = await completeJob(
				db,
				getDriveBucket(platform)!,
				String(body.id || ''),
				cleanRunnerName(body.runner),
				{ name: String(body.output_name || 'output'), mime: String(body.output_mime || 'application/octet-stream') },
				summary,
				now
			);
			return jsonResponse({ ok: true, saved_file_id: saved?.savedFileId || '', save_error: saved?.error || '' });
		} catch (err) {
			return jsonResponse({ ok: false, error: err instanceof Error ? err.message : 'complete failed' }, 409);
		}
	}

	if (action === 'runner_progress') {
		return jsonResponse({ ok: true, wanted: await reportProgress(db, String(body.id || ''), cleanRunnerName(body.runner), Number(body.pct), String(body.what || ''), now) });
	}

	if (action === 'studio_cancel') {
		return jsonResponse({ ok: true, cancelled: await cancelJob(db, String(body.id || ''), now) });
	}

	if (action === 'runner_fail') {
		try {
			await failJob(db, String(body.id || ''), cleanRunnerName(body.runner), String(body.error || 'failed'), String(body.log || ''), now);
			return jsonResponse({ ok: true });
		} catch (err) {
			return jsonResponse({ ok: false, error: err instanceof Error ? err.message : 'fail failed' }, 409);
		}
	}

	if (action === 'studio_ack') {
		const id = String(body.id || '').trim();
		const status = String(body.status || 'error');
		const summaryJson = typeof body.summary === 'string' ? body.summary : JSON.stringify(body.summary || {});
		await db
			// Only old-poller jobs; signed jobs are finished through runner_complete / runner_fail.
			.prepare("UPDATE studio_jobs SET status = ?, summary_json = ?, updated_at = ? WHERE id = ? AND ticket = ''")
			.bind(status, summaryJson, now, id)
			.run();
		return jsonResponse({ ok: true, id, status });
	}

	// ---- Folder & File Operations ----
	if (action === 'set_file_text') {
		const id = String(body.id || '').trim();
		const source = ['ocr', 'pdf', 'transcript', 'none'].includes(body.source) ? String(body.source) : 'none';
		// Keep rows bounded: a long lecture transcript is ~100k chars.
		const text = String(body.text ?? '').slice(0, 400_000);
		const owns = await db
			.prepare('SELECT id FROM drive_files WHERE id = ? AND owner_id = ?')
			.bind(id, ownerId)
			.first();
		if (!owns) return jsonResponse({ ok: false, error: 'File not found' }, 404);
		await db
			.prepare(
				`INSERT INTO drive_file_text (file_id, owner_id, source, text, updated_at) VALUES (?, ?, ?, ?, ?)
				 ON CONFLICT(file_id) DO UPDATE SET source = excluded.source, text = excluded.text, updated_at = excluded.updated_at`
			)
			.bind(id, ownerId, text.trim() ? source : 'none', text, now)
			.run();
		return jsonResponse({ ok: true, id, chars: text.length });
	}

	if (action === 'create_folder') {
		const name = sanitizeName(String(body.name || ''), 'New Folder');
		const parentId = String(body.parent_id || '').trim();
		const color = String(body.color || '').slice(0, 20);
		const id = `fld_${now.toString(36)}_${randomHex(4)}`;
		await db
			.prepare(
				`INSERT INTO drive_folders (id, parent_id, owner_id, name, color, starred, trashed_at, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)`
			)
			.bind(id, parentId, ownerId, name, color, now, now)
			.run();
		return jsonResponse({ ok: true, folder: { id, parent_id: parentId, name, color, starred: 0, created_at: now, updated_at: now } });
	}

	if (action === 'rename') {
		const targetType = body.target_type === 'folder' ? 'folder' : 'file';
		const id = String(body.id || '').trim();
		const name = sanitizeName(String(body.name || ''));
		if (!id) return jsonResponse({ ok: false, error: 'Missing id' }, 400);
		if (targetType === 'folder') {
			await db
				.prepare('UPDATE drive_folders SET name = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
				.bind(name, now, id, ownerId)
				.run();
		} else {
			await db
				.prepare('UPDATE drive_files SET name = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
				.bind(name, now, id, ownerId)
				.run();
		}
		return jsonResponse({ ok: true, id, name });
	}

	if (action === 'move') {
		const targetType = body.target_type === 'folder' ? 'folder' : 'file';
		const id = String(body.id || '').trim();
		const targetFolderId = String(body.target_folder_id ?? '').trim();
		if (!id) return jsonResponse({ ok: false, error: 'Missing id' }, 400);
		if (targetType === 'folder') {
			if (targetFolderId && (await isFolderDescendant(db, ownerId, targetFolderId, id))) {
				return jsonResponse({ ok: false, error: 'Cannot move a folder into itself or its subfolder' }, 400);
			}
			await db
				.prepare('UPDATE drive_folders SET parent_id = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
				.bind(targetFolderId, now, id, ownerId)
				.run();
		} else {
			await db
				.prepare('UPDATE drive_files SET folder_id = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
				.bind(targetFolderId, now, id, ownerId)
				.run();
		}
		return jsonResponse({ ok: true, id, target_folder_id: targetFolderId });
	}

	if (action === 'star') {
		const targetType = body.target_type === 'folder' ? 'folder' : 'file';
		const id = String(body.id || '').trim();
		const starred = body.starred ? 1 : 0;
		const tbl = targetType === 'folder' ? 'drive_folders' : 'drive_files';
		await db
			.prepare(`UPDATE ${tbl} SET starred = ?, updated_at = ? WHERE id = ? AND owner_id = ?`)
			.bind(starred, now, id, ownerId)
			.run();
		return jsonResponse({ ok: true, id, starred });
	}

	if (action === 'trash') {
		const targetType = body.target_type === 'folder' ? 'folder' : 'file';
		const id = String(body.id || '').trim();
		if (targetType === 'folder') {
			const ids = await collectFolderTreeIds(db, ownerId, id);
			const stmts: D1PreparedStatement[] = [];
			for (const fid of ids) {
				stmts.push(
					db.prepare('UPDATE drive_folders SET trashed_at = ? WHERE id = ? AND owner_id = ?').bind(now, fid, ownerId),
					db.prepare('UPDATE drive_files SET trashed_at = ? WHERE folder_id = ? AND owner_id = ?').bind(now, fid, ownerId)
				);
			}
			await db.batch(stmts);
		} else {
			await db
				.prepare('UPDATE drive_files SET trashed_at = ? WHERE id = ? AND owner_id = ?')
				.bind(now, id, ownerId)
				.run();
		}
		return jsonResponse({ ok: true, id, trashed_at: now });
	}

	if (action === 'restore') {
		const targetType = body.target_type === 'folder' ? 'folder' : 'file';
		const id = String(body.id || '').trim();
		if (targetType === 'folder') {
			const ids = await collectFolderTreeIds(db, ownerId, id);
			const stmts: D1PreparedStatement[] = [
				db.prepare('UPDATE drive_folders SET trashed_at = 0, parent_id = CASE WHEN parent_id IN (SELECT id FROM drive_folders WHERE trashed_at > 0) THEN "" ELSE parent_id END WHERE id = ? AND owner_id = ?').bind(id, ownerId)
			];
			for (const fid of ids) {
				stmts.push(
					db.prepare('UPDATE drive_folders SET trashed_at = 0 WHERE id = ? AND owner_id = ?').bind(fid, ownerId),
					db.prepare('UPDATE drive_files SET trashed_at = 0 WHERE folder_id = ? AND owner_id = ?').bind(fid, ownerId)
				);
			}
			await db.batch(stmts);
		} else {
			await db
				.prepare('UPDATE drive_files SET trashed_at = 0 WHERE id = ? AND owner_id = ?')
				.bind(id, ownerId)
				.run();
		}
		return jsonResponse({ ok: true, id });
	}

	if (action === 'delete_forever') {
		const bucket = getDriveBucket(platform);
		const targetType = body.target_type === 'folder' ? 'folder' : 'file';
		const id = String(body.id || '').trim();
		if (targetType === 'folder') {
			const ids = await collectFolderTreeIds(db, ownerId, id);
			for (const fid of ids) {
				const fRes = await db
					.prepare('SELECT id, r2_key FROM drive_files WHERE folder_id = ? AND owner_id = ?')
					.bind(fid, ownerId)
					.all<{ id: string; r2_key: string }>();
				for (const f of fRes.results || []) {
					if (bucket && f.r2_key) await bucket.delete(f.r2_key).catch(() => {});
					await db.batch(deleteKeysForTarget(db, 'file', f.id));
				}
				await db.batch([
					db.prepare('DELETE FROM drive_files WHERE folder_id = ? AND owner_id = ?').bind(fid, ownerId),
					...deleteKeysForTarget(db, 'folder', fid),
					db.prepare('DELETE FROM drive_folders WHERE id = ? AND owner_id = ?').bind(fid, ownerId),
					db.prepare('DELETE FROM drive_file_text WHERE owner_id = ? AND file_id NOT IN (SELECT id FROM drive_files WHERE owner_id = ?)').bind(ownerId, ownerId)
				]);
			}
		} else {
			const row = await db
				.prepare('SELECT r2_key FROM drive_files WHERE id = ? AND owner_id = ?')
				.bind(id, ownerId)
				.first<{ r2_key: string }>();
			if (bucket && row?.r2_key) await bucket.delete(row.r2_key).catch(() => {});
			await db.batch([
				...deleteKeysForTarget(db, 'file', id),
				db.prepare('DELETE FROM drive_files WHERE id = ? AND owner_id = ?').bind(id, ownerId),
				db.prepare('DELETE FROM drive_file_text WHERE file_id = ? AND owner_id = ?').bind(id, ownerId)
			]);
		}
		return jsonResponse({ ok: true, deleted: id });
	}

	if (action === 'empty_trash') {
		const bucket = getDriveBucket(platform);
		const trashedFiles = await db
			.prepare('SELECT id, r2_key FROM drive_files WHERE owner_id = ? AND trashed_at > 0')
			.bind(ownerId)
			.all<{ id: string; r2_key: string }>();
		for (const f of trashedFiles.results || []) {
			if (bucket && f.r2_key) await bucket.delete(f.r2_key).catch(() => {});
			await db.batch(deleteKeysForTarget(db, 'file', f.id));
		}
		await db.batch([
			db.prepare('DELETE FROM drive_files WHERE owner_id = ? AND trashed_at > 0').bind(ownerId),
			db.prepare("DELETE FROM drive_keys WHERE owner_id = ? AND target_type = 'folder' AND target_id IN (SELECT id FROM drive_folders WHERE owner_id = ? AND trashed_at > 0)").bind(ownerId, ownerId),
			db.prepare('DELETE FROM drive_folders WHERE owner_id = ? AND trashed_at > 0').bind(ownerId),
			db.prepare('DELETE FROM drive_file_text WHERE owner_id = ? AND file_id NOT IN (SELECT id FROM drive_files WHERE owner_id = ?)').bind(ownerId, ownerId)
		]);
		return jsonResponse({ ok: true, emptied: (trashedFiles.results || []).length });
	}

	// ---- Access keys (/cosmo/k/<token>): links with view / add / edit / delete permissions ----
	const keyBucket = () => getDriveBucket(platform) as unknown as MultipartBucket | undefined;
	const keyFail = (err: unknown) => {
		if (err instanceof KeyError) return jsonResponse({ ok: false, error: err.message }, err.status);
		throw err;
	};

	if (action === 'create_key') {
		try {
			return jsonResponse({ ok: true, ...(await createKey(db, ownerId, parseKeyOptions(body), now)) });
		} catch (err) {
			return keyFail(err);
		}
	}

	if (action === 'update_key') {
		try {
			return jsonResponse({ ok: true, ...(await updateKey(db, ownerId, String(body.token || '').trim(), parseKeyOptions(body), now)) });
		} catch (err) {
			return keyFail(err);
		}
	}

	if (action === 'revoke_key') {
		const token = String(body.token || '').trim();
		await revokeKey(db, keyBucket(), ownerId, token);
		return jsonResponse({ ok: true, revoked: token });
	}

	// ---- Web Push: notify the owner's devices when upload-link files arrive ----
	if (action === 'push_status') {
		const keys = await getVapidKeys(db, now);
		const endpoint = String(body.endpoint || '');
		const devices = await db
			.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE owner_id = ?')
			.bind(ownerId)
			.first<{ n: number }>();
		const mine = endpoint
			? await db.prepare('SELECT 1 AS x FROM push_subscriptions WHERE endpoint = ? AND owner_id = ?').bind(endpoint, ownerId).first()
			: null;
		return jsonResponse({ ok: true, public_key: keys.publicKey, subscribed: !!mine, devices: devices?.n ?? 0 });
	}

	if (action === 'push_subscribe') {
		try {
			const sub = (body.subscription || {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
			await savePushSubscription(db, ownerId, sub, String(body.device_label || ''), now);
		} catch (err) {
			return jsonResponse({ ok: false, error: err instanceof Error ? err.message : 'Could not save' }, 400);
		}
		const sent = await notifyOwner(db, ownerId, {
			title: 'Notifications are on',
			body: 'You’ll get one here when files arrive through an upload link, or something is wrong with the rig.',
			url: '/cosmo',
			tag: 'push-test'
		});
		return jsonResponse({ ok: true, ...sent });
	}

	if (action === 'push_unsubscribe') {
		await db
			.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND owner_id = ?')
			.bind(String(body.endpoint || ''), ownerId)
			.run();
		return jsonResponse({ ok: true });
	}

	return jsonResponse({ ok: false, error: `Unknown drive POST action: ${action}` }, 400);
};

/**
 * Raw uploads:
 *   ?action=runner_output&id=&runner=     a job's result, from the rig runner
 *   ?action=upload_part&file_id=&part=N   one part of the owner's own big file (ownerUploads.ts)
 * A raw body with a real Content-Type passes SvelteKit's CSRF check without an Origin header.
 */
export const PUT: RequestHandler = async ({ url, request, platform }) => {
	const db = getDriveDb(platform);
	const bucket = getDriveBucket(platform);
	if (!db || !bucket) return jsonResponse({ ok: false, error: 'Storage not available' }, 500);
	const guard = await requireOwner(request, platform);
	if (!guard.ok) return guard.response;
	if (url.searchParams.get('action') === 'upload_part') {
		try {
			const length = Number(request.headers.get('content-length') || 0);
			if (length > UPLOAD_PART_BYTES) throw new KeyError('That part is too big', 413);
			const part = await uploadPart(db, bucket as unknown as MultipartBucket, OWNER_UPLOAD, String(url.searchParams.get('file_id') || ''), Number(url.searchParams.get('part')), length, await request.arrayBuffer());
			return jsonResponse({ ok: true, ...part });
		} catch (err) {
			if (err instanceof KeyError) return jsonResponse({ ok: false, error: err.message }, err.status);
			throw err;
		}
	}
	if (url.searchParams.get('action') !== 'runner_output') return jsonResponse({ ok: false, error: 'Unknown PUT action' }, 400);
	try {
		const mime = (request.headers.get('content-type') || '').split(';')[0].trim();
		const stored = await storeOutput(db, bucket, String(url.searchParams.get('id') || ''), cleanRunnerName(url.searchParams.get('runner')), request.body ?? new ArrayBuffer(0), Number(request.headers.get('content-length') || 0), mime);
		return jsonResponse({ ok: true, ...stored });
	} catch (err) {
		return jsonResponse({ ok: false, error: err instanceof Error ? err.message : 'upload failed' }, 409);
	}
};
