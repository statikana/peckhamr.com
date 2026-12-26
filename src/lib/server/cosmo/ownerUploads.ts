/**
 * The owner's own big files, sent to Cosmo in parts, since Cloudflare turns away requests over
 * 100 MB. Same parts and same table as uploads through links (cosmo/keys.ts), under a token no link
 * can have. What's left behind is cleared by the same nightly sweep.
 */
import { randomHex } from '../platform/crypto.ts';
import { KeyError, UPLOAD_PART_BYTES, checkRoom, getPending, joinParts, mimeFor, partCount, type PartStore } from './keys.ts';
import { addFile } from './rows.ts';

/** Links' tokens are long and random. This can't be looked up as one: it has no row in drive_keys. */
export const OWNER_UPLOAD = { token: 'owner' } as const;
const MAX_PARTS = 10_000;

export async function startOwnerUpload(db: Database, bucket: PartStore, ownerId: string, input: { name: string; mime: string; size: number }, now: number) {
	const size = Number(input.size);
	if (!Number.isInteger(size) || size <= 0) throw new KeyError('Empty files can’t be uploaded', 400);
	if (partCount(size) > MAX_PARTS) throw new KeyError('That file is too big to send from a browser', 413);
	await checkRoom(db, bucket, size, 'Cosmo’s disk is full');

	const fileId = `fil_${now.toString(36)}_${randomHex(5)}`;
	const r2Key = `drive/${ownerId}/${fileId}`;
	const mime = mimeFor(String(input.mime || '').slice(0, 120), input.name);
	const mp = await bucket.createMultipartUpload(r2Key, { partBytes: UPLOAD_PART_BYTES });
	await db
		.prepare(
			`INSERT INTO drive_upload_pending
			 (file_id, token, owner_id, r2_key, upload_id, name, mime_type, size_bytes, uploader, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?)`
		)
		.bind(fileId, OWNER_UPLOAD.token, ownerId, r2Key, mp.uploadId, input.name, mime, size, now)
		.run();
	return { file_id: fileId, part_bytes: UPLOAD_PART_BYTES, parts: partCount(size) };
}

export interface OwnerFile {
	id: string;
	name: string;
	mime_type: string;
	size_bytes: number;
	folder_id: string;
}

/** Puts the file in its folder. Safe to ask twice: a phone can lose the answer to the first. */
export async function completeOwnerUpload(
	db: Database,
	bucket: PartStore,
	ownerId: string,
	fileId: string,
	folderId: string,
	parts: Array<{ part_number: number; etag: string }>,
	now: number,
	commit: <T>(fn: () => Promise<T>) => Promise<T> = (fn) => fn()
): Promise<OwnerFile> {
	const done = await db
		.prepare('SELECT id, name, mime_type, size_bytes, folder_id FROM drive_files WHERE id = ? AND owner_id = ?')
		.bind(fileId, ownerId)
		.first<OwnerFile>();
	if (done) return done;

	const p = await getPending(db, OWNER_UPLOAD.token, fileId);
	// Joined already, but stopped before it was filed (a restart in between): carry on from there.
	if (!(await bucket.head(p.r2_key))) await joinParts(db, bucket, p, parts);
	return commit(async () => {
		// A folder deleted while the file was on its way: My Drive, not nowhere.
		const folder = folderId
			? await db.prepare('SELECT id FROM drive_folders WHERE id = ? AND owner_id = ? AND trashed_at = 0').bind(folderId, ownerId).first<{ id: string }>()
			: null;
		const file: OwnerFile = { id: p.file_id, name: p.name, mime_type: p.mime_type, size_bytes: p.size_bytes, folder_id: folder?.id ?? '' };
		await db.batch([
			addFile(db, { id: file.id, folderId: file.folder_id, ownerId, name: file.name, mime: file.mime_type, size: file.size_bytes, key: p.r2_key, from: 'web' }, now),
			db.prepare('DELETE FROM drive_upload_pending WHERE file_id = ?').bind(p.file_id)
		]);
		return file;
	});
}
