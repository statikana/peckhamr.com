/**
 * The owner's own big files, sent to Cosmo in parts, since Cloudflare turns away requests over
 * 100 MB. Same parts and same table as uploads through links (cosmo/keys.ts), under a token no link
 * can have. What's left behind is cleared by the same nightly sweep.
 */
import { randomHex } from '../platform/crypto.ts';
import { KeyError, UPLOAD_PART_BYTES, checkRoom, getPending, joinParts, mimeFor, partCount, releasePending, type PartStore, type PendingRow } from './keys.ts';
import { addFile } from './rows.ts';

/** Links' tokens are long and random. This can't be looked up as one: it has no row in drive_keys. */
export const OWNER_UPLOAD = { token: 'owner' } as const;
const MAX_PARTS = 10_000;

interface Announced {
	name: string;
	mime: string;
	size: number;
}
interface Part {
	part_number: number;
	etag: string;
}

export async function startOwnerUpload(db: Database, bucket: PartStore, ownerId: string, input: Announced, now: number, fileId = `fil_${now.toString(36)}_${randomHex(5)}`) {
	const size = Number(input.size);
	if (!Number.isInteger(size) || size <= 0) throw new KeyError('Empty files can’t be uploaded', 400);
	if (partCount(size) > MAX_PARTS) throw new KeyError('That file is too big to send from a browser', 413);
	await checkRoom(db, bucket, size, 'Cosmo’s disk is full');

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

const arrived = (db: Database, ownerId: string, fileId: string) =>
	db.prepare('SELECT id, name, mime_type, size_bytes, folder_id FROM drive_files WHERE id = ? AND owner_id = ?').bind(fileId, ownerId).first<OwnerFile>();

/** Like the ids made here (rows.ts), and nothing else: it becomes part of a path. */
const FILE_ID = /^fil_[0-9a-z]{6,12}_[0-9a-f]{10}$/;

/**
 * For a page that keeps a file until it's here (Capture). It makes the file's id itself and asks with
 * the same one again after a break, and hears what's here already: the parts, or all of it. So
 * however often an answer gets lost, it stays one file.
 */
export async function resumeOwnerUpload(db: Database, bucket: PartStore, ownerId: string, fileId: string, input: Announced, now: number): Promise<{ file: OwnerFile } | { file_id: string; part_bytes: number; parts: number; have: Part[] }> {
	if (!FILE_ID.test(fileId)) throw new KeyError('Not a file’s id', 400);
	const file = await arrived(db, ownerId, fileId);
	if (file) return { file };
	// Moved out of Cosmo's folder since: it did arrive.
	const gone = await db.prepare("SELECT row_json FROM drive_missing WHERE id = ? AND kind = 'file'").bind(fileId).first<{ row_json: string }>();
	if (gone) {
		const { id, name, mime_type, size_bytes, folder_id } = JSON.parse(gone.row_json) as OwnerFile;
		return { file: { id, name, mime_type, size_bytes, folder_id } };
	}

	const p = await db.prepare('SELECT * FROM drive_upload_pending WHERE file_id = ? AND token = ?').bind(fileId, OWNER_UPLOAD.token).first<PendingRow>();
	if (p) {
		const plan = { file_id: fileId, part_bytes: UPLOAD_PART_BYTES, parts: partCount(p.size_bytes) };
		// All of it is together, and it only has to be filed: nothing more to send.
		if (await bucket.head(p.r2_key)) return { ...plan, have: Array.from({ length: plan.parts }, (_, i) => ({ part_number: i + 1, etag: 'joined' })) };
		const have = p.size_bytes === Number(input.size) ? await bucket.resumeMultipartUpload(p.r2_key, p.upload_id).parts().catch(() => null) : null;
		if (have) return { ...plan, have: have.map((h) => ({ part_number: h.partNumber, etag: h.etag })) };
		await releasePending(db, bucket, p);
	}
	return { ...(await startOwnerUpload(db, bucket, ownerId, input, now, fileId)), have: [] };
}

/** Puts the file in its folder. Safe to ask twice: a phone can lose the answer to the first. */
export async function completeOwnerUpload(
	db: Database,
	bucket: PartStore,
	ownerId: string,
	fileId: string,
	folderId: string,
	parts: Part[],
	now: number,
	commit: <T>(fn: () => Promise<T>) => Promise<T> = (fn) => fn(),
	/** When it was made, if it had to wait for a connection. */
	made = now
): Promise<OwnerFile> {
	const done = await arrived(db, ownerId, fileId);
	if (done) return done;

	const p = await getPending(db, OWNER_UPLOAD.token, fileId);
	// Joined already, but stopped before it was filed (a restart in between): carry on from there.
	if (!(await bucket.head(p.r2_key))) await joinParts(db, bucket, p, parts);
	return commit(async () => {
		const faster = await arrived(db, ownerId, fileId); // the same page in another tab
		if (faster) return faster;
		// A folder deleted while the file was on its way: My Drive, not nowhere.
		const folder = folderId
			? await db.prepare('SELECT id FROM drive_folders WHERE id = ? AND owner_id = ? AND trashed_at = 0').bind(folderId, ownerId).first<{ id: string }>()
			: null;
		const file: OwnerFile = { id: p.file_id, name: p.name, mime_type: p.mime_type, size_bytes: p.size_bytes, folder_id: folder?.id ?? '' };
		await db.batch([
			addFile(db, { id: file.id, folderId: file.folder_id, ownerId, name: file.name, mime: file.mime_type, size: file.size_bytes, key: p.r2_key, from: 'web', made }, now),
			db.prepare('DELETE FROM drive_upload_pending WHERE file_id = ?').bind(p.file_id)
		]);
		return file;
	});
}
