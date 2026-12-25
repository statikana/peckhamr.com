/**
 * cosmo/keys.ts: access keys for Cosmo (/cosmo/k/<token>), one kind of link with granular
 * permissions. They replaced share links and upload links (migration 0007).
 *
 * A key points at a folder ('' = My Drive) or a single file and grants:
 *   view    none | own | all   list and download files
 *   add     yes / no           upload new files into the folder (count cap, per-file size cap)
 *   edit    none | own | all   replace a file's contents (same size cap) or rename it
 *   delete  none | own | all   move a file to the owner's trash
 *   convert yes / no           use Studio (/studio/api) on the owner's PC; results are saved
 *                              into the folder only when the key can also add files
 *   tex     yes / no           compile TeX to PDF on the rig (/studio/api?op=tex), same saving rule
 * "own" means files added with this key (drive_upload_files), whoever holds the key.
 * "all" means every live file directly in the key's folder, or the key's file.
 *
 * The owner's own big files use the same parts (ownerUploads.ts).
 *
 * Uploads arrive in parts: `start` reserves a slot and opens the upload, the
 * client PUTs fixed-size parts, `complete` checks the size and adds the file. Replacements go
 * to a fresh file and swap in only on complete, so a failed replace leaves the original.
 */

import { randomHex } from '../platform/crypto.ts';
import { note } from '../status/activity.ts';
import { cosmoRoom, type HasCapacity } from './room.ts';

export const MB = 1024 * 1024;
/** Part size for every upload. Equal parts, except the last. */
export const UPLOAD_PART_BYTES = 25 * MB;
export const MAX_FILE_BYTES_CAP = 5 * 1024 * MB;
export const MIN_FILE_BYTES = MB;
export const MAX_FILES_CAP = 10_000;
export const MAX_WINDOW_HOURS = 24 * 90;
export const STALE_PENDING_MS = 12 * 3600 * 1000;

export type Scope = 'none' | 'own' | 'all';
const SCOPES: readonly Scope[] = ['none', 'own', 'all'];

export interface KeyRow {
	token: string;
	owner_id: string;
	target_type: 'folder' | 'file';
	target_id: string;
	label: string;
	can_view: Scope;
	can_add: number;
	can_edit: Scope;
	can_delete: Scope;
	can_convert: number;
	can_tex: number;
	max_files: number;
	max_file_bytes: number;
	expires_at: number;
	files_used: number;
	bytes_uploaded: number;
	download_count: number;
	created_at: number;
	updated_at: number;
	/** When it was last used to open, add or run something; 0 never. */
	last_used_at: number;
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
	/** Existing drive file this upload replaces ('' for a new file). */
	replaces_file_id: string;
}

/** The slice of FileStore this module uses (so tests can pass a fake). */
export interface PartStore extends HasCapacity {
	createMultipartUpload(key: string, options?: PartialUploadOptions & { partBytes?: number }): Promise<{ uploadId: string }>;
	resumeMultipartUpload(
		key: string,
		uploadId: string
	): {
		uploadPart(partNumber: number, value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob): Promise<UploadedPart>;
		complete(parts: UploadedPart[]): Promise<unknown>;
		abort(): Promise<void>;
	};
	head(key: string): Promise<{ size: number } | null>;
	delete(key: string): Promise<void>;
}

export class KeyError extends Error {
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

export function isExpired(key: Pick<KeyRow, 'expires_at'>, now: number): boolean {
	return key.expires_at > 0 && key.expires_at <= now;
}

/** Files still allowed to be added, or null when unlimited. */
export function remainingFiles(key: Pick<KeyRow, 'max_files' | 'files_used'>): number | null {
	return key.max_files > 0 ? Math.max(0, key.max_files - key.files_used) : null;
}

export type KeyStatus = 'active' | 'expired' | 'full';

/** 'full': an upload key (no view permission) with no files left to add. It can still edit what it added. */
export function keyStatus(key: KeyRow, now: number): KeyStatus {
	if (isExpired(key, now)) return 'expired';
	if (key.can_add && key.can_view === 'none' && remainingFiles(key) === 0) return 'full';
	return 'active';
}

export interface KeyPermissions {
	view: Scope;
	add: boolean;
	edit: Scope;
	delete: Scope;
	convert: boolean;
	tex: boolean;
}

export function permissionsOf(key: KeyRow): KeyPermissions {
	return { view: key.can_view, add: !!key.can_add, edit: key.can_edit, delete: key.can_delete, convert: !!key.can_convert, tex: !!key.can_tex };
}

export interface KeyOptions extends KeyPermissions {
	targetType: 'folder' | 'file';
	targetId: string;
	label: string;
	maxFiles: number;
	maxFileBytes: number;
	/** 0 = never expires. */
	windowHours: number;
	/** On update: leave the expiry as it is. */
	keepExpiry: boolean;
}

function scopeOf(v: unknown, field: string): Scope {
	const s = String(v ?? 'none') as Scope;
	if (!SCOPES.includes(s)) throw new KeyError(`${field} must be none, own or all`, 400);
	return s;
}

/** Validates the owner's create / update request. Throws KeyError(400) on bad input. */
export function parseKeyOptions(body: Record<string, unknown>): KeyOptions {
	const targetType = body.target_type === 'file' ? 'file' : 'folder';
	const view = scopeOf(body.view, 'view');
	const edit = scopeOf(body.edit, 'edit');
	const del = scopeOf(body.delete, 'delete');
	let add = body.add === true || body.add === 1 || body.add === '1';
	const convert = body.convert === true || body.convert === 1 || body.convert === '1';
	const tex = body.tex === true || body.tex === 1 || body.tex === '1';
	if (targetType === 'file') {
		if (add) throw new KeyError('A key for a single file can’t add files', 400);
		if (view === 'own' || edit === 'own' || del === 'own') {
			throw new KeyError('A key for a single file has no "own" files; use none or all', 400);
		}
		add = false;
	}
	if (view === 'none' && !add && edit === 'none' && del === 'none' && !convert && !tex) {
		throw new KeyError('Give the key at least one permission', 400);
	}
	const usesOwn = view === 'own' || edit === 'own' || del === 'own';
	if (usesOwn && !add) throw new KeyError('"Own" files only exist when the key can add files', 400);

	const maxFiles = add ? Number(body.max_files ?? 0) : 0;
	if (!Number.isInteger(maxFiles) || maxFiles < 0 || maxFiles > MAX_FILES_CAP) {
		throw new KeyError(`max_files must be 0 (unlimited) to ${MAX_FILES_CAP}`, 400);
	}
	let maxFileBytes = 0;
	if (add || edit !== 'none' || convert || tex) {
		const mb = Number(body.max_file_mb);
		maxFileBytes = Math.round(mb * MB);
		if (!Number.isFinite(mb) || maxFileBytes < MIN_FILE_BYTES || maxFileBytes > MAX_FILE_BYTES_CAP) {
			throw new KeyError(`max_file_mb must be 1 to ${MAX_FILE_BYTES_CAP / MB}`, 400);
		}
	}
	const windowHours = Number(body.window_hours ?? 0);
	if (!Number.isFinite(windowHours) || windowHours < 0 || windowHours > MAX_WINDOW_HOURS) {
		throw new KeyError(`window_hours must be 0 (never expires) to ${MAX_WINDOW_HOURS}`, 400);
	}
	return {
		targetType,
		targetId: String(body.target_id ?? '').trim(),
		label: String(body.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 100),
		view,
		add,
		edit,
		delete: del,
		convert,
		tex,
		maxFiles,
		maxFileBytes,
		windowHours,
		keepExpiry: body.keep_expiry === true
	};
}

const MIME_BY_EXT: Record<string, string> = {
	jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic',
	avif: 'image/avif', svg: 'image/svg+xml', pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv',
	json: 'application/json', tex: 'application/x-tex', zip: 'application/zip', mp4: 'video/mp4', mov: 'video/quicktime',
	webm: 'video/webm', mkv: 'video/x-matroska', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', flac: 'audio/flac',
	ogg: 'audio/ogg', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};

/** The sent Content-Type, or a guess from the file name when it's missing or generic (scripts often send octet-stream). */
export function mimeFor(sent: string, name: string): string {
	const m = (sent || '').split(';')[0].trim().toLowerCase();
	if (m && m !== 'application/octet-stream') return m;
	const ext = /\.([a-z0-9]+)$/i.exec(name || '')?.[1]?.toLowerCase() || '';
	return MIME_BY_EXT[ext] || m || 'application/octet-stream';
}

/**
 * A file's name out of a request header. Scripts percent-encode it; iPhone Shortcuts send it as it
 * is, which arrives as UTF-8 read as Latin-1. Without an ending it gets the one its type has.
 */
export function nameFrom(raw: string, mime: string): string {
	let name = raw;
	try {
		name = /%[0-9a-f]{2}/i.test(raw) ? decodeURIComponent(raw) : new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(raw, (c) => c.charCodeAt(0)));
	} catch {
		// it was meant as it came
	}
	name = name.trim().replace(/\.+$/, '');
	if (!name || /\.[a-z0-9]{1,8}$/i.test(name)) return name;
	const type = mime.split(';')[0].trim().toLowerCase();
	const ext = Object.entries(MIME_BY_EXT).find(([, m]) => m === type)?.[0];
	return ext ? `${name}.${ext}` : name;
}

export function uploadDescription(label: string, uploader: string): string {
	const via = label ? `link "${label}"` : 'a link';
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

async function checkTarget(db: Database, ownerId: string, type: 'folder' | 'file', id: string) {
	if (type === 'folder' && !id) return; // My Drive
	const table = type === 'folder' ? 'drive_folders' : 'drive_files';
	const row = await db.prepare(`SELECT id FROM ${table} WHERE id = ? AND owner_id = ? AND trashed_at = 0`).bind(id, ownerId).first();
	if (!row) throw new KeyError(type === 'folder' ? 'Folder not found' : 'File not found', 404);
}

function expiryFrom(opts: KeyOptions, now: number): number {
	return opts.windowHours > 0 ? now + Math.round(opts.windowHours * 3600 * 1000) : 0;
}

export async function createKey(db: Database, ownerId: string, opts: KeyOptions, now: number) {
	await checkTarget(db, ownerId, opts.targetType, opts.targetId);
	const token = randomHex(12);
	const expiresAt = expiryFrom(opts, now);
	await db
		.prepare(
			`INSERT INTO drive_keys
			 (token, owner_id, target_type, target_id, label, can_view, can_add, can_edit, can_delete, can_convert, can_tex,
			  max_files, max_file_bytes, expires_at, files_used, bytes_uploaded, download_count, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?)`
		)
		.bind(
			token,
			ownerId,
			opts.targetType,
			opts.targetId,
			opts.label,
			opts.view,
			opts.add ? 1 : 0,
			opts.edit,
			opts.delete,
			opts.convert ? 1 : 0,
			opts.tex ? 1 : 0,
			opts.maxFiles,
			opts.maxFileBytes,
			expiresAt,
			now,
			now
		)
		.run();
	return { token, expires_at: expiresAt };
}

/** Changes a key's permissions, limits, label or expiry. Its target can't change. */
export async function updateKey(db: Database, ownerId: string, token: string, opts: KeyOptions, now: number) {
	const key = await db.prepare('SELECT * FROM drive_keys WHERE token = ? AND owner_id = ?').bind(token, ownerId).first<KeyRow>();
	if (!key) throw new KeyError('Key not found', 404);
	if (key.target_type === 'file' && opts.add) throw new KeyError('A key for a single file can’t add files', 400);
	const expiresAt = opts.keepExpiry ? key.expires_at : expiryFrom(opts, now);
	await db
		.prepare(
			`UPDATE drive_keys SET label = ?, can_view = ?, can_add = ?, can_edit = ?, can_delete = ?, can_convert = ?, can_tex = ?,
			   max_files = ?, max_file_bytes = ?, expires_at = ?, updated_at = ?
			 WHERE token = ? AND owner_id = ?`
		)
		.bind(opts.label, opts.view, opts.add ? 1 : 0, opts.edit, opts.delete, opts.convert ? 1 : 0, opts.tex ? 1 : 0, opts.maxFiles, opts.maxFileBytes, expiresAt, now, token, ownerId)
		.run();
	return { token, expires_at: expiresAt };
}

export async function listKeys(db: Database, ownerId: string, now: number) {
	const res = await db
		.prepare(
			`SELECT k.*,
			        CASE WHEN k.target_type = 'file' THEN COALESCE(fi.name, '')
			             WHEN k.target_id = '' THEN 'My Drive' ELSE COALESCE(fo.name, '') END AS target_name,
			        CASE WHEN k.target_type = 'file' THEN fi.id IS NOT NULL
			             WHEN k.target_id = '' THEN 1 ELSE fo.id IS NOT NULL END AS target_ok,
			        (SELECT COUNT(*) FROM drive_upload_pending p WHERE p.token = k.token) AS in_progress
			 FROM drive_keys k
			 LEFT JOIN drive_folders fo ON k.target_type = 'folder' AND fo.id = k.target_id AND fo.owner_id = k.owner_id AND fo.trashed_at = 0
			 LEFT JOIN drive_files fi ON k.target_type = 'file' AND fi.id = k.target_id AND fi.owner_id = k.owner_id AND fi.trashed_at = 0
			 WHERE k.owner_id = ?
			 ORDER BY k.created_at DESC LIMIT 200`
		)
		.bind(ownerId)
		.all<KeyRow & { target_name: string; target_ok: number; in_progress: number }>();
	return (res.results || []).map((k) => ({ ...k, target_ok: !!k.target_ok, status: keyStatus(k, now), remaining: remainingFiles(k) }));
}

/**
 * Deletes the key, aborts its unfinished uploads and forgets which files it added. Files stay in
 * the drive.
 */
export async function revokeKey(db: Database, bucket: PartStore | undefined, ownerId: string, token: string): Promise<{ label: string } | null> {
	const key = await db.prepare('SELECT token, label FROM drive_keys WHERE token = ? AND owner_id = ?').bind(token, ownerId).first<KeyRow>();
	const pending = await db
		.prepare('SELECT * FROM drive_upload_pending WHERE token = ? AND owner_id = ?')
		.bind(token, ownerId)
		.all<PendingRow>();
	for (const p of pending.results || []) {
		await bucket?.resumeMultipartUpload(p.r2_key, p.upload_id).abort().catch(() => {});
	}
	await db.batch([
		db.prepare('DELETE FROM drive_upload_pending WHERE token = ? AND owner_id = ?').bind(token, ownerId),
		...(key ? [db.prepare('DELETE FROM drive_upload_files WHERE token = ?').bind(token)] : []),
		db.prepare('DELETE FROM drive_keys WHERE token = ? AND owner_id = ?').bind(token, ownerId)
	]);
	return key;
}

/** Removes every key pointing at a file or folder that is being deleted for good. */
export function deleteKeysForTarget(db: Database, type: 'folder' | 'file', id: string): Statement[] {
	return [db.prepare('DELETE FROM drive_keys WHERE target_type = ? AND target_id = ?').bind(type, id)];
}

/** Active view-all key per target, for the drive's "Shared" markers. */
export async function viewKeysByTarget(db: Database, ownerId: string, now: number): Promise<Map<string, string>> {
	const res = await db
		.prepare(
			`SELECT token, target_type, target_id FROM drive_keys
			 WHERE owner_id = ? AND can_view = 'all' AND (expires_at = 0 OR expires_at > ?) ORDER BY created_at ASC`
		)
		.bind(ownerId, now)
		.all<{ token: string; target_type: string; target_id: string }>();
	const map = new Map<string, string>();
	for (const k of res.results || []) {
		const id = `${k.target_type}:${k.target_id}`;
		if (!map.has(id)) map.set(id, k.token);
	}
	return map;
}

// ---------------------------------------------------------------- public side

/** What the log calls a link. */
export const linkName = (key: Pick<KeyRow, 'label'>) => key.label || 'A link without a name';

export async function getKey(db: Database, token: string): Promise<KeyRow> {
	if (!/^[0-9a-f]{16,64}$/.test(token)) throw new KeyError('Link not found', 404);
	const key = await db.prepare('SELECT * FROM drive_keys WHERE token = ?').bind(token).first<KeyRow>();
	if (!key) throw new KeyError('Link not found', 404);
	const now = Date.now();
	if (now - (key.last_used_at || 0) > 10 * 60_000) {
		db.prepare('UPDATE drive_keys SET last_used_at = ? WHERE token = ?').bind(now, token).run().catch(() => {});
		note('link_open', linkName(key));
	}
	return key;
}

export function assertOpen(key: KeyRow, now: number) {
	if (isExpired(key, now)) throw new KeyError('This link has expired', 410);
}

/** `verb` is what the link can't do: 'show', 'change', 'delete' or 'add'. */
function deny(verb: string): never {
	throw new KeyError(`This link can’t ${verb} files`, 403);
}

export interface KeyFile {
	id: string;
	name: string;
	mime_type: string;
	size_bytes: number;
	updated_at: number;
	description: string;
	/** Added with this key. */
	own: boolean;
	can_edit: boolean;
	can_delete: boolean;
}

function allows(scope: Scope, own: boolean): boolean {
	return scope === 'all' || (scope === 'own' && own);
}

/** What the public page shows. Names the folder or file only when the key can view. */
export async function keyInfo(db: Database, key: KeyRow, now: number) {
	let targetName = '';
	let targetOk = true;
	if (key.target_type === 'file') {
		const f = await db
			.prepare('SELECT name FROM drive_files WHERE id = ? AND owner_id = ? AND trashed_at = 0')
			.bind(key.target_id, key.owner_id)
			.first<{ name: string }>();
		targetOk = !!f;
		targetName = f?.name || '';
	} else if (key.target_id) {
		const f = await db
			.prepare('SELECT name FROM drive_folders WHERE id = ? AND owner_id = ? AND trashed_at = 0')
			.bind(key.target_id, key.owner_id)
			.first<{ name: string }>();
		targetOk = !!f;
		targetName = f?.name || '';
	}
	return {
		label: key.label,
		target_type: key.target_type,
		target_name: key.can_view === 'all' ? targetName : '',
		target_ok: targetOk,
		permissions: permissionsOf(key),
		status: keyStatus(key, now),
		max_files: key.max_files,
		remaining: remainingFiles(key),
		max_file_bytes: key.max_file_bytes,
		expires_at: key.expires_at,
		part_bytes: UPLOAD_PART_BYTES
	};
}

export type KeyInfo = Awaited<ReturnType<typeof keyInfo>>;

function toKeyFile(key: KeyRow, f: Omit<KeyFile, 'own' | 'can_edit' | 'can_delete'> & { own: number | boolean }): KeyFile {
	const own = !!f.own;
	return {
		id: f.id,
		name: f.name,
		mime_type: f.mime_type,
		size_bytes: f.size_bytes,
		updated_at: f.updated_at,
		description: f.description || '',
		own,
		can_edit: allows(key.can_edit, own),
		can_delete: allows(key.can_delete, own)
	};
}

/** A drive_files row as FILE_COLS selects it (own comes back from SQLite as 0 / 1). */
type RawFile = Omit<KeyFile, 'own' | 'can_edit' | 'can_delete'> & { own: number };

const FILE_COLS = `f.id, f.name, f.mime_type, f.size_bytes, f.updated_at, f.description,
	EXISTS (SELECT 1 FROM drive_upload_files u WHERE u.file_id = f.id AND u.token = ?) AS own`;

/** Files the key can list: none, the ones it added, or everything directly in its folder (or its file). */
export async function listKeyFiles(db: Database, key: KeyRow, now: number): Promise<KeyFile[]> {
	assertOpen(key, now);
	if (key.can_view === 'none') return [];
	let sql: string;
	const binds: unknown[] = [key.token];
	if (key.target_type === 'file') {
		sql = `SELECT ${FILE_COLS} FROM drive_files f WHERE f.id = ? AND f.owner_id = ? AND f.trashed_at = 0`;
		binds.push(key.target_id, key.owner_id);
	} else if (key.can_view === 'own') {
		sql = `SELECT ${FILE_COLS} FROM drive_files f JOIN drive_upload_files k ON k.file_id = f.id AND k.token = ?
		       WHERE f.owner_id = ? AND f.trashed_at = 0 ORDER BY f.created_at DESC LIMIT 1000`;
		binds.push(key.token, key.owner_id);
	} else {
		sql = `SELECT ${FILE_COLS} FROM drive_files f WHERE f.folder_id = ? AND f.owner_id = ? AND f.trashed_at = 0
		       ORDER BY LOWER(f.name) ASC LIMIT 1000`;
		binds.push(key.target_id, key.owner_id);
	}
	const res = await db.prepare(sql).bind(...binds).all<RawFile>();
	return (res.results || []).map((f) => toKeyFile(key, f));
}

interface ResolvedFile extends KeyFile {
	r2_key: string;
	folder_id: string;
}

/**
 * A file this key may act on with `scope`. "own" files are found wherever the owner moved them;
 * "all" means the key's file, or a live file directly in the key's folder.
 */
async function resolveFile(db: Database, key: KeyRow, fileId: string, scope: Scope, verb: string): Promise<ResolvedFile> {
	if (scope === 'none') deny(verb);
	const f = await db
		.prepare(`SELECT ${FILE_COLS}, f.r2_key, f.folder_id, f.trashed_at FROM drive_files f WHERE f.id = ? AND f.owner_id = ?`)
		.bind(key.token, String(fileId || ''), key.owner_id)
		.first<RawFile & { r2_key: string; folder_id: string; trashed_at: number }>();
	if (!f || f.trashed_at > 0) throw new KeyError('File not found', 404);
	const inTarget = key.target_type === 'file' ? f.id === key.target_id : f.folder_id === key.target_id;
	const own = !!f.own;
	if (!(scope === 'all' ? inTarget || own : own)) {
		throw new KeyError(inTarget ? `This link can only ${verb} files added with it` : 'File not found', inTarget ? 403 : 404);
	}
	return { ...toKeyFile(key, f), r2_key: f.r2_key, folder_id: f.folder_id };
}

/** A file to stream for download, counting the download. */
export async function fileForDownload(db: Database, key: KeyRow, fileId: string, now: number) {
	assertOpen(key, now);
	const id = key.target_type === 'file' && !fileId ? key.target_id : fileId;
	const f = await resolveFile(db, key, id, key.can_view, 'show');
	db.prepare('UPDATE drive_keys SET download_count = download_count + 1 WHERE token = ?')
		.bind(key.token)
		.run()
		.catch(() => {});
	return f;
}

/** Details of specific files this key may edit or delete, for a page that can't list (view = none). */
export async function describeFiles(db: Database, key: KeyRow, ids: string[], now: number): Promise<KeyFile[]> {
	assertOpen(key, now);
	const out: ResolvedFile[] = [];
	for (const id of ids.slice(0, 200)) {
		for (const scope of [key.can_view, key.can_edit, key.can_delete]) {
			try {
				out.push(await resolveFile(db, key, id, scope, 'show'));
				break;
			} catch {
				// try the next permission
			}
		}
	}
	return out.map((f) => ({
		id: f.id,
		name: f.name,
		mime_type: f.mime_type,
		size_bytes: f.size_bytes,
		updated_at: f.updated_at,
		description: f.description,
		own: f.own,
		can_edit: f.can_edit,
		can_delete: f.can_delete
	}));
}

export async function releasePending(db: Database, bucket: PartStore, p: PendingRow) {
	await bucket.resumeMultipartUpload(p.r2_key, p.upload_id).abort().catch(() => {});
	const del = await db.prepare('DELETE FROM drive_upload_pending WHERE file_id = ?').bind(p.file_id).run();
	// Only give the slot back if this call removed the row (no double release). Replacements took none.
	if (del.meta.changes > 0 && !p.replaces_file_id) {
		await db.prepare('UPDATE drive_keys SET files_used = MAX(0, files_used - 1) WHERE token = ?').bind(p.token).run();
	}
}

async function releaseStale(db: Database, bucket: PartStore, token: string, now: number) {
	const stale = await db
		.prepare('SELECT * FROM drive_upload_pending WHERE token = ? AND created_at < ?')
		.bind(token, now - STALE_PENDING_MS)
		.all<PendingRow>();
	for (const p of stale.results || []) await releasePending(db, bucket, p);
}

/** Nightly sweep: release every abandoned upload, on any key. Returns how many were released. */
export async function releaseAllStale(db: Database, bucket: PartStore, now: number): Promise<number> {
	const stale = await db
		.prepare('SELECT * FROM drive_upload_pending WHERE created_at < ?')
		.bind(now - STALE_PENDING_MS)
		.all<PendingRow>();
	for (const p of stale.results || []) await releasePending(db, bucket, p);
	return (stale.results || []).length;
}

/** Nightly: forget "added with this key" records whose key or file is gone for good. */
export async function pruneKeyFiles(db: Database): Promise<number> {
	const res = await db
		.prepare(
			`DELETE FROM drive_upload_files
			 WHERE token NOT IN (SELECT token FROM drive_keys)
			    OR (file_id NOT IN (SELECT id FROM drive_files) AND file_id NOT IN (SELECT id FROM drive_missing))`
		)
		.run();
	return res.meta.changes ?? 0;
}

/** Uploads in progress count in full, so several at once can't overshoot the disk together. */
export async function checkRoom(db: Database, bucket: HasCapacity, addBytes: number, message = 'The drive behind this link is out of space') {
	const pending = await db.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS bytes FROM drive_upload_pending').first<{ bytes: number }>();
	if (addBytes > 0 && Number(pending?.bytes || 0) + addBytes > (await cosmoRoom(bucket))) {
		throw new KeyError(message, 507);
	}
}

function checkSize(key: KeyRow, size: number) {
	if (!Number.isInteger(size) || size <= 0) throw new KeyError('Empty files can’t be uploaded', 400);
	if (size > key.max_file_bytes) {
		throw new KeyError(`Too big: this link takes files up to ${Math.round(key.max_file_bytes / MB)} MB`, 413);
	}
}

export interface StartInput {
	name: string;
	size: number;
	mime: string;
	uploader: string;
}

export async function startUpload(db: Database, bucket: PartStore, key: KeyRow, input: StartInput, now: number) {
	if (!key.can_add) deny('add');
	assertOpen(key, now);
	await releaseStale(db, bucket, key.token, now);
	const size = Number(input.size);
	checkSize(key, size);

	if (key.target_id) {
		const folder = await db
			.prepare('SELECT id FROM drive_folders WHERE id = ? AND owner_id = ? AND trashed_at = 0')
			.bind(key.target_id, key.owner_id)
			.first();
		if (!folder) throw new KeyError('This link’s folder no longer exists', 410);
	}
	await checkRoom(db, bucket, size);

	// Reserve a slot atomically so parallel uploads can't overshoot max_files.
	const reserve = await db
		.prepare(
			`UPDATE drive_keys SET files_used = files_used + 1
			 WHERE token = ? AND can_add = 1 AND (expires_at = 0 OR expires_at > ?) AND (max_files = 0 OR files_used < max_files)`
		)
		.bind(key.token, now)
		.run();
	if (!reserve.meta.changes) throw new KeyError('This link has no files left', 410);

	const fileId = `fil_${now.toString(36)}_${randomHex(5)}`;
	const r2Key = `drive/${key.owner_id}/${fileId}`;
	const mime = String(input.mime || '').slice(0, 120) || 'application/octet-stream';
	const name = cleanName(String(input.name || ''), `upload_${now}`);
	const uploader = String(input.uploader || '').replace(/\s+/g, ' ').trim().slice(0, 80);
	try {
		const mp = await bucket.createMultipartUpload(r2Key, { partBytes: UPLOAD_PART_BYTES });
		await db
			.prepare(
				`INSERT INTO drive_upload_pending
				 (file_id, token, owner_id, r2_key, upload_id, name, mime_type, size_bytes, uploader, created_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
			)
			.bind(fileId, key.token, key.owner_id, r2Key, mp.uploadId, name, mime, size, uploader, now)
			.run();
	} catch (err) {
		await db.prepare('UPDATE drive_keys SET files_used = MAX(0, files_used - 1) WHERE token = ?').bind(key.token).run();
		throw err;
	}
	return { file_id: fileId, part_bytes: UPLOAD_PART_BYTES, parts: partCount(size) };
}

/**
 * Starts replacing a file's contents (edit permission). Same per-file cap as adding, no slot used.
 * The new bytes go to a fresh file; the drive keeps the old version until `complete` succeeds.
 */
export async function startReplace(
	db: Database,
	bucket: PartStore,
	key: KeyRow,
	fileId: string,
	input: { name?: string; size: number; mime?: string },
	now: number
) {
	assertOpen(key, now);
	const file = await resolveFile(db, key, fileId, key.can_edit, 'change');
	await releaseStale(db, bucket, key.token, now);
	const size = Number(input.size);
	checkSize(key, size);
	await checkRoom(db, bucket, size); // written next to the original, then swapped in

	const uploadId = `rpl_${now.toString(36)}_${randomHex(5)}`;
	const r2Key = `drive/${key.owner_id}/${file.id}.${now.toString(36)}${randomHex(2)}`;
	const mime = String(input.mime || '').slice(0, 120) || file.mime_type || 'application/octet-stream';
	const name = input.name ? cleanName(String(input.name), file.name) : file.name;
	const mp = await bucket.createMultipartUpload(r2Key, { partBytes: UPLOAD_PART_BYTES });
	await db
		.prepare(
			`INSERT INTO drive_upload_pending
			 (file_id, token, owner_id, r2_key, upload_id, name, mime_type, size_bytes, uploader, created_at, replaces_file_id)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)`
		)
		.bind(uploadId, key.token, key.owner_id, r2Key, mp.uploadId, name, mime, size, now, file.id)
		.run();
	return { file_id: uploadId, part_bytes: UPLOAD_PART_BYTES, parts: partCount(size) };
}

export async function getPending(db: Database, token: string, fileId: string): Promise<PendingRow> {
	const p = await db
		.prepare('SELECT * FROM drive_upload_pending WHERE file_id = ? AND token = ?')
		.bind(fileId, token)
		.first<PendingRow>();
	if (!p) throw new KeyError('Upload not found (it may have been cancelled or the link revoked)', 404);
	return p;
}

export async function uploadPart(
	db: Database,
	bucket: PartStore,
	key: Pick<KeyRow, 'token'>,
	fileId: string,
	partNumber: number,
	contentLength: number,
	body: ReadableStream | ArrayBuffer
) {
	const p = await getPending(db, key.token, fileId);
	const want = expectedPartSize(p.size_bytes, partNumber);
	if (want < 0) throw new KeyError('Bad part number', 400);
	// Exact lengths per part mean the finished file is exactly the size checked at start.
	if (contentLength !== want) throw new KeyError(`Part ${partNumber} must be ${want} bytes`, 400);
	const part = await bucket.resumeMultipartUpload(p.r2_key, p.upload_id).uploadPart(partNumber, body);
	return { part_number: part.partNumber, etag: part.etag };
}

/** A finished upload. replaced is set when it changed an existing file. */
export interface CompletedFile {
	id: string;
	name: string;
	size_bytes: number;
	replaced?: boolean;
}

/** Turns the parts into one object at `p.r2_key`, exactly as big as announced. */
export async function joinParts(db: Database, bucket: PartStore, p: PendingRow, parts: Array<{ part_number: number; etag: string }>) {
	const count = partCount(p.size_bytes);
	const sorted = [...parts]
		.map((x) => ({ partNumber: Number(x.part_number), etag: String(x.etag || '') }))
		.sort((a, b) => a.partNumber - b.partNumber);
	if (sorted.length !== count || sorted.some((x, i) => x.partNumber !== i + 1 || !x.etag)) {
		throw new KeyError(`Expected ${count} uploaded part(s)`, 400);
	}
	await bucket.resumeMultipartUpload(p.r2_key, p.upload_id).complete(sorted);

	const head = await bucket.head(p.r2_key);
	if (!head || head.size !== p.size_bytes) {
		await bucket.delete(p.r2_key).catch(() => {});
		await releasePending(db, bucket, p);
		throw new KeyError('Upload size didn’t match', 400);
	}
}

export async function completeUpload(
	db: Database,
	bucket: PartStore,
	key: KeyRow,
	fileId: string,
	parts: Array<{ part_number: number; etag: string }>,
	now: number,
	/** Runs the last step, once the bytes are together, with nothing else changing the drive. */
	commit: <T>(fn: () => Promise<T>) => Promise<T> = (fn) => fn()
): Promise<CompletedFile> {
	const p = await getPending(db, key.token, fileId);
	if (p.size_bytes > key.max_file_bytes) {
		await releasePending(db, bucket, p);
		throw new KeyError('This link takes smaller files now', 413);
	}
	await joinParts(db, bucket, p, parts);
	return commit(() => (p.replaces_file_id ? finishReplace(db, bucket, key, p, now) : finishAdd(db, key, p, now)));
}

async function finishAdd(db: Database, key: KeyRow, p: PendingRow, now: number): Promise<CompletedFile> {

	// Keep the folder only if it still exists; otherwise land in My Drive rather than an orphan id.
	let folderId = key.target_id;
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
			.bind(p.file_id, folderId, p.owner_id, p.name, p.mime_type, p.size_bytes, p.r2_key, uploadDescription(key.label, p.uploader), now, now),
		db.prepare('DELETE FROM drive_upload_pending WHERE file_id = ?').bind(p.file_id),
		db.prepare('UPDATE drive_keys SET bytes_uploaded = bytes_uploaded + ? WHERE token = ?').bind(p.size_bytes, key.token),
		db
			.prepare("INSERT OR REPLACE INTO drive_upload_files (file_id, token, edit_key_hash, created_at) VALUES (?, ?, '', ?)")
			.bind(p.file_id, key.token, now)
	]);
	return { id: p.file_id, name: p.name, size_bytes: p.size_bytes };
}

/** Swaps the finished replacement in and deletes the old bytes, if the key may still edit it. */
async function finishReplace(db: Database, bucket: PartStore, key: KeyRow, p: PendingRow, now: number): Promise<CompletedFile> {
	let target: ResolvedFile;
	try {
		target = await resolveFile(db, key, p.replaces_file_id, key.can_edit, 'change');
	} catch (err) {
		await bucket.delete(p.r2_key).catch(() => {});
		await db.prepare('DELETE FROM drive_upload_pending WHERE file_id = ?').bind(p.file_id).run();
		throw err instanceof KeyError ? new KeyError(`Can’t replace this file anymore: ${err.message}`, 410) : err;
	}
	await db.batch([
		db
			.prepare(
				`UPDATE drive_files SET r2_key = ?, name = ?, mime_type = ?, size_bytes = ?, sha256 = '', updated_at = ?
				 WHERE id = ? AND owner_id = ?`
			)
			.bind(p.r2_key, p.name, p.mime_type, p.size_bytes, now, target.id, p.owner_id),
		// Text pulled from the old contents (OCR, PDF, transcript) no longer applies.
		db.prepare('DELETE FROM drive_file_text WHERE file_id = ?').bind(target.id),
		db.prepare('DELETE FROM drive_upload_pending WHERE file_id = ?').bind(p.file_id),
		db.prepare('UPDATE drive_keys SET bytes_uploaded = bytes_uploaded + ? WHERE token = ?').bind(p.size_bytes, key.token)
	]);
	if (target.r2_key && target.r2_key !== p.r2_key) await bucket.delete(target.r2_key).catch(() => {});
	return { id: target.id, name: p.name, size_bytes: p.size_bytes, replaced: true };
}

export async function renameFile(db: Database, key: KeyRow, fileId: string, name: string, now: number) {
	assertOpen(key, now);
	const file = await resolveFile(db, key, fileId, key.can_edit, 'change');
	const clean = cleanName(String(name || ''), '');
	if (!clean) throw new KeyError('Name can’t be empty', 400);
	await db.prepare('UPDATE drive_files SET name = ?, updated_at = ? WHERE id = ?').bind(clean, now, file.id).run();
	return { id: file.id, name: clean };
}

/** Moves the file to the owner's trash (recoverable there). A file this key added frees its slot. */
export async function deleteFile(db: Database, key: KeyRow, fileId: string, now: number) {
	assertOpen(key, now);
	const file = await resolveFile(db, key, fileId, key.can_delete, 'delete');
	await db.batch([
		db.prepare('UPDATE drive_files SET trashed_at = ?, updated_at = ? WHERE id = ?').bind(now, now, file.id),
		...(file.own
			? [
					db.prepare('DELETE FROM drive_upload_files WHERE file_id = ? AND token = ?').bind(file.id, key.token),
					db.prepare('UPDATE drive_keys SET files_used = MAX(0, files_used - 1) WHERE token = ?').bind(key.token)
				]
			: [])
	]);
	return { id: file.id, name: file.name, deleted: true };
}

/**
 * One-request upload for scripts (`curl -T file ".../cosmo/api/key?token=…&name=…"`): start, a
 * single part and complete in one go, up to UPLOAD_PART_BYTES. With `replaceId`, it replaces
 * that file's contents instead (edit permission).
 */
/** A stream in pieces of exactly `size` bytes, the last one shorter. */
async function* pieces(body: ReadableStream, size: number): AsyncGenerator<ArrayBuffer> {
	let waiting: Uint8Array[] = [];
	let have = 0;
	const take = (n: number): ArrayBuffer => {
		const all = new Uint8Array(have);
		let at = 0;
		for (const w of waiting) (all.set(w, at), (at += w.byteLength));
		waiting = have > n ? [all.slice(n)] : [];
		have = Math.max(0, have - n);
		return all.buffer.slice(0, n);
	};
	for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
		waiting.push(chunk);
		have += chunk.byteLength;
		while (have >= size) yield take(size);
	}
	if (have) yield take(have);
}

/** A whole file in one request, any size the link allows: written to disk part by part as it comes in. */
export async function uploadAtOnce(
	db: Database,
	bucket: PartStore,
	key: KeyRow,
	input: { name: string; mime: string; uploader: string },
	contentLength: number,
	body: ReadableStream | ArrayBuffer,
	now: number,
	replaceId?: string,
	commit?: <T>(fn: () => Promise<T>) => Promise<T>
) {
	if (!Number.isInteger(contentLength) || contentLength <= 0) throw new KeyError('Content-Length required', 411);
	const started = replaceId
		? await startReplace(db, bucket, key, replaceId, { name: input.name, mime: input.mime, size: contentLength }, now)
		: await startUpload(db, bucket, key, { ...input, size: contentLength }, now);
	try {
		const parts: Array<Awaited<ReturnType<typeof uploadPart>>> = [];
		for await (const piece of body instanceof ArrayBuffer ? [body] : pieces(body, UPLOAD_PART_BYTES)) parts.push(await uploadPart(db, bucket, key, started.file_id, parts.length + 1, piece.byteLength, piece));
		return await completeUpload(db, bucket, key, started.file_id, parts, now, commit);
	} catch (err) {
		await abortUpload(db, bucket, key, started.file_id).catch(() => {});
		throw err;
	}
}

/** Cancelled or a part failed: drop the upload and give the slot back. */
export async function abortUpload(db: Database, bucket: PartStore, key: Pick<KeyRow, 'token'>, fileId: string) {
	const p = await db
		.prepare('SELECT * FROM drive_upload_pending WHERE file_id = ? AND token = ?')
		.bind(fileId, key.token)
		.first<PendingRow>();
	if (p) await releasePending(db, bucket, p);
}
