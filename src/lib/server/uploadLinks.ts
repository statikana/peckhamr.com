/**
 * uploadLinks.ts: public upload links for Cosmo (/cosmo/u/<token>).
 *
 * The owner creates a link with a file count (or unlimited), a time window and a per-file size
 * cap. Anyone holding the token can then upload into the link's folder without signing in.
 *
 * Every file goes up as an R2 multipart upload so large files stream straight to R2 and never
 * sit in Worker memory: `start` reserves a slot and opens the upload, the client PUTs fixed-size
 * parts, `complete` checks the size and adds the file to the drive. A reservation that is never
 * completed is released after STALE_PENDING_MS so it doesn't eat the link's file count.
 */

import { randomHex } from './cf.ts';

export const MB = 1024 * 1024;
/** Part size for every upload. R2 needs equal parts (except the last), at least 5 MB. */
export const UPLOAD_PART_BYTES = 25 * MB;
export const MAX_FILE_BYTES_CAP = 5 * 1024 * MB;
export const MIN_FILE_BYTES = MB;
export const MAX_FILES_CAP = 10_000;
export const MAX_WINDOW_HOURS = 24 * 90;
/** Same 10 GB reference the storage meter shows. Public uploads can't push the drive past it. */
export const DRIVE_QUOTA_BYTES = 10 * 1024 * MB;
export const STALE_PENDING_MS = 12 * 3600 * 1000;

export interface UploadLinkRow {
	token: string;
	owner_id: string;
	folder_id: string;
	label: string;
	max_files: number;
	max_file_bytes: number;
	expires_at: number;
	files_used: number;
	bytes_uploaded: number;
	created_at: number;
}

export interface PendingRow {
	file_id: string;
	token: string;
	owner_id: string;
	r2_key: string;
	upload_id: string;
	name: string;
	mime_type: string;
	size_bytes: number;
	uploader: string;
	created_at: number;
}

/** The slice of R2Bucket this module uses (so tests can pass a fake). */
export interface MultipartBucket {
	createMultipartUpload(key: string, options?: R2MultipartOptions): Promise<{ uploadId: string }>;
	resumeMultipartUpload(
		key: string,
		uploadId: string
	): {
		uploadPart(partNumber: number, value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob): Promise<R2UploadedPart>;
		complete(parts: R2UploadedPart[]): Promise<unknown>;
		abort(): Promise<void>;
	};
	head(key: string): Promise<{ size: number } | null>;
	delete(key: string): Promise<void>;
}

export class UploadLinkError extends Error {
	readonly status: number;
	constructor(message: string, status: number) {
		super(message);
		this.status = status;
	}
}

// ---------------------------------------------------------------- pure helpers

export function partCount(size: number, partBytes = UPLOAD_PART_BYTES): number {
	return Math.max(1, Math.ceil(size / partBytes));
}

/** Exact byte length part `n` (1-based) must have for a file of `size`. */
export function expectedPartSize(size: number, n: number, partBytes = UPLOAD_PART_BYTES): number {
	const count = partCount(size, partBytes);
	if (!Number.isInteger(n) || n < 1 || n > count) return -1;
	return n < count ? partBytes : size - partBytes * (count - 1);
}

export type LinkStatus = 'active' | 'expired' | 'full';

export function linkStatus(link: Pick<UploadLinkRow, 'expires_at' | 'max_files' | 'files_used'>, now: number): LinkStatus {
	if (link.expires_at <= now) return 'expired';
	if (link.max_files > 0 && link.files_used >= link.max_files) return 'full';
	return 'active';
}

/** Files still allowed, or null when unlimited. */
export function remainingFiles(link: Pick<UploadLinkRow, 'max_files' | 'files_used'>): number | null {
	return link.max_files > 0 ? Math.max(0, link.max_files - link.files_used) : null;
}

export interface LinkOptions {
	label: string;
	folderId: string;
	maxFiles: number;
	maxFileBytes: number;
	windowHours: number;
}

/** Validates the owner's create request. Throws UploadLinkError(400) on bad input. */
export function parseLinkOptions(body: Record<string, unknown>): LinkOptions {
	const maxFiles = Number(body.max_files ?? 0);
	if (!Number.isInteger(maxFiles) || maxFiles < 0 || maxFiles > MAX_FILES_CAP) {
		throw new UploadLinkError(`max_files must be 0 (unlimited) to ${MAX_FILES_CAP}`, 400);
	}
	const maxFileMb = Number(body.max_file_mb);
	const maxFileBytes = Math.round(maxFileMb * MB);
	if (!Number.isFinite(maxFileMb) || maxFileBytes < MIN_FILE_BYTES || maxFileBytes > MAX_FILE_BYTES_CAP) {
		throw new UploadLinkError(`max_file_mb must be 1 to ${MAX_FILE_BYTES_CAP / MB}`, 400);
	}
	const windowHours = Number(body.window_hours);
	if (!Number.isFinite(windowHours) || windowHours <= 0 || windowHours > MAX_WINDOW_HOURS) {
		throw new UploadLinkError(`window_hours must be above 0 and at most ${MAX_WINDOW_HOURS}`, 400);
	}
	return {
		label: String(body.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 100),
		folderId: String(body.folder_id ?? '').trim(),
		maxFiles,
		maxFileBytes,
		windowHours
	};
}

export function uploadDescription(label: string, uploader: string): string {
	const via = label ? `upload link "${label}"` : 'an upload link';
	return (uploader ? `Uploaded by ${uploader} via ${via}` : `Uploaded via ${via}`).slice(0, 500);
}

function cleanName(raw: string, fallback: string): string {
	const clean = raw
		.replace(/[\x00-\x1f/\\]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 180);
	return clean || fallback;
}

// ---------------------------------------------------------------- owner side

export async function createUploadLink(db: D1Database, ownerId: string, opts: LinkOptions, now: number) {
	if (opts.folderId) {
		const folder = await db
			.prepare('SELECT id FROM drive_folders WHERE id = ? AND owner_id = ? AND trashed_at = 0')
			.bind(opts.folderId, ownerId)
			.first();
		if (!folder) throw new UploadLinkError('Folder not found', 404);
	}
	const token = randomHex(12);
	const expiresAt = now + Math.round(opts.windowHours * 3600 * 1000);
	await db
		.prepare(
			`INSERT INTO drive_upload_links
			 (token, owner_id, folder_id, label, max_files, max_file_bytes, expires_at, files_used, bytes_uploaded, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
		)
		.bind(token, ownerId, opts.folderId, opts.label, opts.maxFiles, opts.maxFileBytes, expiresAt, now)
		.run();
	return { token, expires_at: expiresAt };
}

export async function listUploadLinks(db: D1Database, ownerId: string, now: number) {
	const res = await db
		.prepare(
			`SELECT l.*, COALESCE(f.name, '') AS folder_name,
			        (SELECT COUNT(*) FROM drive_upload_pending p WHERE p.token = l.token) AS in_progress
			 FROM drive_upload_links l
			 LEFT JOIN drive_folders f ON f.id = l.folder_id AND f.owner_id = l.owner_id
			 WHERE l.owner_id = ?
			 ORDER BY l.created_at DESC LIMIT 100`
		)
		.bind(ownerId)
		.all<UploadLinkRow & { folder_name: string; in_progress: number }>();
	return (res.results || []).map((l) => ({ ...l, status: linkStatus(l, now) }));
}

/** Deletes the link and aborts its unfinished uploads. Finished files stay in the drive. */
export async function revokeUploadLink(db: D1Database, bucket: MultipartBucket | undefined, ownerId: string, token: string) {
	const pending = await db
		.prepare('SELECT * FROM drive_upload_pending WHERE token = ? AND owner_id = ?')
		.bind(token, ownerId)
		.all<PendingRow>();
	for (const p of pending.results || []) {
		await bucket?.resumeMultipartUpload(p.r2_key, p.upload_id).abort().catch(() => {});
	}
	await db.batch([
		db.prepare('DELETE FROM drive_upload_pending WHERE token = ? AND owner_id = ?').bind(token, ownerId),
		db.prepare('DELETE FROM drive_upload_links WHERE token = ? AND owner_id = ?').bind(token, ownerId)
	]);
}

// ---------------------------------------------------------------- public side

async function getLink(db: D1Database, token: string): Promise<UploadLinkRow> {
	if (!/^[0-9a-f]{16,64}$/.test(token)) throw new UploadLinkError('Upload link not found', 404);
	const link = await db.prepare('SELECT * FROM drive_upload_links WHERE token = ?').bind(token).first<UploadLinkRow>();
	if (!link) throw new UploadLinkError('Upload link not found', 404);
	return link;
}

/** What the public upload page shows. Doesn't reveal the owner or the folder. */
export async function uploadLinkInfo(db: D1Database, token: string, now: number) {
	const link = await getLink(db, token);
	return {
		label: link.label,
		status: linkStatus(link, now),
		max_files: link.max_files,
		remaining: remainingFiles(link),
		max_file_bytes: link.max_file_bytes,
		expires_at: link.expires_at,
		part_bytes: UPLOAD_PART_BYTES
	};
}

async function releasePending(db: D1Database, bucket: MultipartBucket, p: PendingRow) {
	await bucket.resumeMultipartUpload(p.r2_key, p.upload_id).abort().catch(() => {});
	const del = await db.prepare('DELETE FROM drive_upload_pending WHERE file_id = ?').bind(p.file_id).run();
	// Only give the slot back if this call removed the row (no double release on races).
	if (del.meta.changes > 0) {
		await db
			.prepare('UPDATE drive_upload_links SET files_used = MAX(0, files_used - 1) WHERE token = ?')
			.bind(p.token)
			.run();
	}
}

async function releaseStale(db: D1Database, bucket: MultipartBucket, token: string, now: number) {
	const stale = await db
		.prepare('SELECT * FROM drive_upload_pending WHERE token = ? AND created_at < ?')
		.bind(token, now - STALE_PENDING_MS)
		.all<PendingRow>();
	for (const p of stale.results || []) await releasePending(db, bucket, p);
}

/** Nightly sweep: release every abandoned upload, on any link. Returns how many were released. */
export async function releaseAllStale(db: D1Database, bucket: MultipartBucket, now: number): Promise<number> {
	const stale = await db
		.prepare('SELECT * FROM drive_upload_pending WHERE created_at < ?')
		.bind(now - STALE_PENDING_MS)
		.all<PendingRow>();
	for (const p of stale.results || []) await releasePending(db, bucket, p);
	return (stale.results || []).length;
}

export interface StartInput {
	name: string;
	size: number;
	mime: string;
	uploader: string;
}

export async function startUpload(db: D1Database, bucket: MultipartBucket, token: string, input: StartInput, now: number) {
	const link = await getLink(db, token);
	await releaseStale(db, bucket, token, now);

	const size = Number(input.size);
	if (!Number.isInteger(size) || size <= 0) throw new UploadLinkError('Empty files can’t be uploaded', 400);
	if (size > link.max_file_bytes) {
		throw new UploadLinkError(`Too big: this link takes files up to ${Math.round(link.max_file_bytes / MB)} MB`, 413);
	}
	if (link.expires_at <= now) throw new UploadLinkError('This upload link has expired', 410);

	if (link.folder_id) {
		const folder = await db
			.prepare('SELECT id FROM drive_folders WHERE id = ? AND owner_id = ? AND trashed_at = 0')
			.bind(link.folder_id, link.owner_id)
			.first();
		if (!folder) throw new UploadLinkError('This upload link’s folder no longer exists', 410);
	}

	const used = await db
		.prepare(
			`SELECT (SELECT COALESCE(SUM(size_bytes), 0) FROM drive_files WHERE owner_id = ?)
			      + (SELECT COALESCE(SUM(size_bytes), 0) FROM drive_upload_pending WHERE owner_id = ?) AS bytes`
		)
		.bind(link.owner_id, link.owner_id)
		.first<{ bytes: number }>();
	if (Number(used?.bytes || 0) + size > DRIVE_QUOTA_BYTES) {
		throw new UploadLinkError('The drive behind this link is out of space', 507);
	}

	// Reserve a slot atomically so parallel uploads can't overshoot max_files.
	const reserve = await db
		.prepare(
			`UPDATE drive_upload_links SET files_used = files_used + 1
			 WHERE token = ? AND expires_at > ? AND (max_files = 0 OR files_used < max_files)`
		)
		.bind(token, now)
		.run();
	if (!reserve.meta.changes) throw new UploadLinkError('This upload link has no files left', 410);

	const fileId = `fil_${now.toString(36)}_${randomHex(5)}`;
	const r2Key = `drive/${link.owner_id}/${fileId}`;
	const mime = String(input.mime || '').slice(0, 120) || 'application/octet-stream';
	const name = cleanName(String(input.name || ''), `upload_${now}`);
	const uploader = String(input.uploader || '').replace(/\s+/g, ' ').trim().slice(0, 80);
	try {
		const mp = await bucket.createMultipartUpload(r2Key, { httpMetadata: { contentType: mime } });
		await db
			.prepare(
				`INSERT INTO drive_upload_pending
				 (file_id, token, owner_id, r2_key, upload_id, name, mime_type, size_bytes, uploader, created_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
			)
			.bind(fileId, token, link.owner_id, r2Key, mp.uploadId, name, mime, size, uploader, now)
			.run();
	} catch (err) {
		await db.prepare('UPDATE drive_upload_links SET files_used = MAX(0, files_used - 1) WHERE token = ?').bind(token).run();
		throw err;
	}
	return { file_id: fileId, part_bytes: UPLOAD_PART_BYTES, parts: partCount(size) };
}

async function getPending(db: D1Database, token: string, fileId: string): Promise<PendingRow> {
	const p = await db
		.prepare('SELECT * FROM drive_upload_pending WHERE file_id = ? AND token = ?')
		.bind(fileId, token)
		.first<PendingRow>();
	if (!p) throw new UploadLinkError('Upload not found (it may have been cancelled or the link revoked)', 404);
	return p;
}

export async function uploadPart(
	db: D1Database,
	bucket: MultipartBucket,
	token: string,
	fileId: string,
	partNumber: number,
	contentLength: number,
	body: ReadableStream | ArrayBuffer
) {
	const p = await getPending(db, token, fileId);
	const want = expectedPartSize(p.size_bytes, partNumber);
	if (want < 0) throw new UploadLinkError('Bad part number', 400);
	// Exact lengths per part mean the finished file is exactly the size checked at start.
	if (contentLength !== want) throw new UploadLinkError(`Part ${partNumber} must be ${want} bytes`, 400);
	const part = await bucket.resumeMultipartUpload(p.r2_key, p.upload_id).uploadPart(partNumber, body);
	return { part_number: part.partNumber, etag: part.etag };
}

export async function completeUpload(
	db: D1Database,
	bucket: MultipartBucket,
	token: string,
	fileId: string,
	parts: Array<{ part_number: number; etag: string }>,
	now: number
) {
	const p = await getPending(db, token, fileId);
	const link = await db.prepare('SELECT * FROM drive_upload_links WHERE token = ?').bind(token).first<UploadLinkRow>();
	if (!link) throw new UploadLinkError('Upload link not found', 404);

	const count = partCount(p.size_bytes);
	const sorted = [...parts]
		.map((x) => ({ partNumber: Number(x.part_number), etag: String(x.etag || '') }))
		.sort((a, b) => a.partNumber - b.partNumber);
	if (sorted.length !== count || sorted.some((x, i) => x.partNumber !== i + 1 || !x.etag)) {
		throw new UploadLinkError(`Expected ${count} uploaded part(s)`, 400);
	}
	await bucket.resumeMultipartUpload(p.r2_key, p.upload_id).complete(sorted);

	const head = await bucket.head(p.r2_key);
	if (!head || head.size !== p.size_bytes || head.size > link.max_file_bytes) {
		await bucket.delete(p.r2_key).catch(() => {});
		await releasePending(db, bucket, p);
		throw new UploadLinkError('Upload size didn’t match', 400);
	}

	// Keep the folder only if it still exists; otherwise land in My Drive rather than an orphan id.
	let folderId = link.folder_id;
	if (folderId) {
		const folder = await db
			.prepare('SELECT id FROM drive_folders WHERE id = ? AND owner_id = ? AND trashed_at = 0')
			.bind(folderId, p.owner_id)
			.first();
		if (!folder) folderId = '';
	}

	await db.batch([
		db
			.prepare(
				`INSERT INTO drive_files
				 (id, folder_id, owner_id, name, mime_type, size_bytes, r2_key, sha256, starred, description, source_device, trashed_at, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, '', 0, ?, 'upload-link', 0, ?, ?)`
			)
			.bind(p.file_id, folderId, p.owner_id, p.name, p.mime_type, p.size_bytes, p.r2_key, uploadDescription(link.label, p.uploader), now, now),
		db.prepare('DELETE FROM drive_upload_pending WHERE file_id = ?').bind(p.file_id),
		db.prepare('UPDATE drive_upload_links SET bytes_uploaded = bytes_uploaded + ? WHERE token = ?').bind(p.size_bytes, token)
	]);
	return { id: p.file_id, name: p.name, size_bytes: p.size_bytes };
}

/**
 * One-request upload for scripts (`curl -T file ".../cosmo/api/drop?token=…&name=…"`): start, a
 * single part and complete in one go. Limited to one part's worth (UPLOAD_PART_BYTES); bigger
 * files use the start / part / complete flow.
 */
export async function uploadSmallFile(
	db: D1Database,
	bucket: MultipartBucket,
	token: string,
	input: { name: string; mime: string; uploader: string },
	contentLength: number,
	body: ReadableStream | ArrayBuffer,
	now: number
) {
	if (!Number.isInteger(contentLength) || contentLength <= 0) throw new UploadLinkError('Content-Length required', 411);
	if (contentLength > UPLOAD_PART_BYTES) {
		throw new UploadLinkError(
			`One-request uploads take up to ${UPLOAD_PART_BYTES / MB} MB; use start/part/complete for bigger files`,
			413
		);
	}
	const started = await startUpload(db, bucket, token, { ...input, size: contentLength }, now);
	try {
		const part = await uploadPart(db, bucket, token, started.file_id, 1, contentLength, body);
		return await completeUpload(db, bucket, token, started.file_id, [part], now);
	} catch (err) {
		await abortUpload(db, bucket, token, started.file_id).catch(() => {});
		throw err;
	}
}

/** Uploader cancelled or a part failed: drop the upload and give the slot back. */
export async function abortUpload(db: D1Database, bucket: MultipartBucket, token: string, fileId: string) {
	const p = await db
		.prepare('SELECT * FROM drive_upload_pending WHERE file_id = ? AND token = ?')
		.bind(fileId, token)
		.first<PendingRow>();
	if (p) await releasePending(db, bucket, p);
}
