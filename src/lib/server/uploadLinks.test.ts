import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMigrations, createSqliteD1 } from './sqliteD1.ts';
import {
	MB,
	STALE_PENDING_MS,
	UPLOAD_PART_BYTES,
	UploadLinkError,
	abortUpload,
	completeUpload,
	createUploadLink,
	expectedPartSize,
	linkStatus,
	listUploadLinks,
	parseLinkOptions,
	partCount,
	revokeUploadLink,
	startUpload,
	uploadDescription,
	uploadLinkInfo,
	uploadPart,
	uploadSmallFile,
	type MultipartBucket
} from './uploadLinks.ts';

/** In-memory R2 stand-in: tracks parts per upload and object sizes. */
function fakeBucket() {
	const uploads = new Map<string, { key: string; parts: Map<number, number>; aborted: boolean }>();
	const objects = new Map<string, number>();
	let n = 0;
	const bucket: MultipartBucket = {
		async createMultipartUpload(key) {
			const uploadId = `up${++n}`;
			uploads.set(uploadId, { key, parts: new Map(), aborted: false });
			return { uploadId };
		},
		resumeMultipartUpload(key, uploadId) {
			const u = uploads.get(uploadId)!;
			return {
				async uploadPart(partNumber, value) {
					const len = value instanceof ArrayBuffer ? value.byteLength : 0;
					u.parts.set(partNumber, len);
					return { partNumber, etag: `e${partNumber}` };
				},
				async complete() {
					objects.set(key, [...u.parts.values()].reduce((a, b) => a + b, 0));
				},
				async abort() {
					u.aborted = true;
				}
			};
		},
		async head(key) {
			return objects.has(key) ? { size: objects.get(key)! } : null;
		},
		async delete(key) {
			objects.delete(key);
		}
	};
	return { bucket, uploads, objects };
}

async function setup(opts: Partial<Record<string, unknown>> = {}) {
	const db = createSqliteD1(':memory:');
	applyMigrations(db, 'drive');
	await db
		.prepare(
			`INSERT INTO drive_folders (id, parent_id, owner_id, name, color, starred, trashed_at, created_at, updated_at)
			 VALUES ('fld_a', '', 'owner', 'Inbox', '', 0, 0, 1, 1)`
		)
		.run();
	const now = 1_000_000;
	const link = await createUploadLink(
		db,
		'owner',
		parseLinkOptions({ folder_id: 'fld_a', max_files: 2, max_file_mb: 10, window_hours: 1, label: 'Trip photos', ...opts }),
		now
	);
	return { db, now, token: link.token, ...fakeBucket() };
}

async function rejects(p: Promise<unknown>, status: number) {
	await assert.rejects(p, (e: unknown) => e instanceof UploadLinkError && e.status === status);
}

/** Uploads a whole file through start/part/complete. */
async function uploadWhole(db: D1Database, bucket: MultipartBucket, token: string, size: number, now: number, name = 'a.jpg') {
	const s = await startUpload(db, bucket, token, { name, size, mime: 'image/jpeg', uploader: 'Sam' }, now);
	const parts = [];
	for (let i = 1; i <= s.parts; i++) {
		const len = expectedPartSize(size, i);
		parts.push(await uploadPart(db, bucket, token, s.file_id, i, len, new ArrayBuffer(len)));
	}
	return completeUpload(db, bucket, token, s.file_id, parts, now);
}

test('part math splits files into equal parts with a short last one', () => {
	assert.equal(partCount(1), 1);
	assert.equal(partCount(UPLOAD_PART_BYTES), 1);
	assert.equal(partCount(UPLOAD_PART_BYTES + 1), 2);
	const size = UPLOAD_PART_BYTES * 2 + 7;
	assert.equal(expectedPartSize(size, 1), UPLOAD_PART_BYTES);
	assert.equal(expectedPartSize(size, 3), 7);
	assert.equal(expectedPartSize(size, 4), -1);
	assert.equal(expectedPartSize(size, 0), -1);
});

test('parseLinkOptions validates counts, sizes and windows', () => {
	const o = parseLinkOptions({ max_files: 0, max_file_mb: 100, window_hours: 168, label: '  a   b ' });
	assert.deepEqual(o, { label: 'a b', folderId: '', maxFiles: 0, maxFileBytes: 100 * MB, windowHours: 168 });
	assert.throws(() => parseLinkOptions({ max_files: -1, max_file_mb: 10, window_hours: 1 }), UploadLinkError);
	assert.throws(() => parseLinkOptions({ max_files: 1.5, max_file_mb: 10, window_hours: 1 }), UploadLinkError);
	assert.throws(() => parseLinkOptions({ max_files: 1, max_file_mb: 0, window_hours: 1 }), UploadLinkError);
	assert.throws(() => parseLinkOptions({ max_files: 1, max_file_mb: 10, window_hours: 0 }), UploadLinkError);
	assert.throws(() => parseLinkOptions({ max_files: 1, max_file_mb: 99999, window_hours: 1 }), UploadLinkError);
});

test('linkStatus and descriptions', () => {
	assert.equal(linkStatus({ expires_at: 10, max_files: 0, files_used: 99 }, 5), 'active');
	assert.equal(linkStatus({ expires_at: 10, max_files: 2, files_used: 2 }, 5), 'full');
	assert.equal(linkStatus({ expires_at: 10, max_files: 2, files_used: 0 }, 10), 'expired');
	assert.equal(uploadDescription('Trip', 'Sam'), 'Uploaded by Sam via upload link "Trip"');
	assert.equal(uploadDescription('', ''), 'Uploaded via an upload link');
});

test('upload lands in the link folder and counts against the file limit', async () => {
	const { db, bucket, token, now } = await setup();
	const big = 10 * MB; // exactly the cap is allowed
	const done = await uploadWhole(db, bucket, token, big, now, 'beach.jpg');
	const file = await db.prepare('SELECT * FROM drive_files WHERE id = ?').bind(done.id).first<Record<string, unknown>>();
	assert.equal(file?.folder_id, 'fld_a');
	assert.equal(file?.owner_id, 'owner');
	assert.equal(file?.name, 'beach.jpg');
	assert.equal(file?.size_bytes, big);
	assert.equal(file?.source_device, 'upload-link');
	assert.equal(file?.description, 'Uploaded by Sam via upload link "Trip photos"');

	const info = await uploadLinkInfo(db, token, now);
	assert.equal(info.remaining, 1);
	assert.equal(info.status, 'active');
	assert.equal('folder_id' in info || 'owner_id' in info, false, 'public info hides owner and folder');

	await uploadWhole(db, bucket, token, 5, now);
	assert.equal((await uploadLinkInfo(db, token, now)).status, 'full');
	await rejects(startUpload(db, bucket, token, { name: 'c', size: 5, mime: '', uploader: '' }, now), 410);

	const [row] = await listUploadLinks(db, 'owner', now);
	assert.equal(row.files_used, 2);
	assert.equal(row.bytes_uploaded, big + 5);
	assert.equal(row.folder_name, 'Inbox');
	assert.equal(row.status, 'full');
});

test('large files go up in several parts', async () => {
	const { db, bucket, objects, token, now } = await setup({ max_file_mb: 60 });
	const size = UPLOAD_PART_BYTES * 2 + 3;
	const done = await uploadWhole(db, bucket, token, size, now);
	assert.equal(objects.get(`drive/owner/${done.id}`), size);
});

test('limits: size cap, expiry, unknown token, exact part lengths', async () => {
	const { db, bucket, token, now } = await setup();
	await rejects(startUpload(db, bucket, token, { name: 'x', size: 10 * MB + 1, mime: '', uploader: '' }, now), 413);
	await rejects(startUpload(db, bucket, token, { name: 'x', size: 0, mime: '', uploader: '' }, now), 400);
	await rejects(startUpload(db, bucket, token, { name: 'x', size: 5, mime: '', uploader: '' }, now + 3600_000), 410);
	await rejects(startUpload(db, bucket, 'f'.repeat(24), { name: 'x', size: 5, mime: '', uploader: '' }, now), 404);
	await rejects(uploadLinkInfo(db, 'not-hex', now), 404);

	const s = await startUpload(db, bucket, token, { name: 'x', size: 100, mime: '', uploader: '' }, now);
	await rejects(uploadPart(db, bucket, token, s.file_id, 1, 101, new ArrayBuffer(101)), 400);
	await rejects(uploadPart(db, bucket, token, s.file_id, 2, 100, new ArrayBuffer(100)), 400);
	await rejects(completeUpload(db, bucket, token, s.file_id, [], now), 400);
});

test('parallel starts never overshoot max_files', async () => {
	const { db, bucket, token, now } = await setup({ max_files: 3 });
	const results = await Promise.allSettled(
		Array.from({ length: 8 }, (_, i) => startUpload(db, bucket, token, { name: `f${i}`, size: 5, mime: '', uploader: '' }, now))
	);
	assert.equal(results.filter((r) => r.status === 'fulfilled').length, 3);
});

test('abort and stale reservations give the slot back', async () => {
	const { db, bucket, uploads, token, now } = await setup({ max_files: 1 });
	const s = await startUpload(db, bucket, token, { name: 'x', size: 5, mime: '', uploader: '' }, now);
	assert.equal((await uploadLinkInfo(db, token, now)).remaining, 0);
	await abortUpload(db, bucket, token, s.file_id);
	await abortUpload(db, bucket, token, s.file_id); // second abort is a no-op, no double release
	assert.equal((await uploadLinkInfo(db, token, now)).remaining, 1);
	assert.ok([...uploads.values()][0].aborted);

	// An abandoned upload is released once it's stale. Links can't outlive their window,
	// so use a long one here.
	const long = await setup({ max_files: 1, window_hours: 24 });
	await startUpload(long.db, long.bucket, long.token, { name: 'x', size: 5, mime: '', uploader: '' }, long.now);
	await rejects(startUpload(long.db, long.bucket, long.token, { name: 'y', size: 5, mime: '', uploader: '' }, long.now + 1000), 410);
	const later = long.now + STALE_PENDING_MS + 1;
	await startUpload(long.db, long.bucket, long.token, { name: 'y', size: 5, mime: '', uploader: '' }, later);
	const pending = await long.db.prepare('SELECT name FROM drive_upload_pending').all<{ name: string }>();
	assert.deepEqual(pending.results.map((p) => p.name), ['y']);
});

test('revoking aborts unfinished uploads but keeps finished files', async () => {
	const { db, bucket, uploads, token, now } = await setup({ max_files: 0 });
	const done = await uploadWhole(db, bucket, token, 5, now);
	const s = await startUpload(db, bucket, token, { name: 'x', size: 5, mime: '', uploader: '' }, now);
	await revokeUploadLink(db, bucket, 'owner', token);
	assert.ok([...uploads.values()].at(-1)!.aborted);
	assert.ok(await db.prepare('SELECT id FROM drive_files WHERE id = ?').bind(done.id).first());
	await rejects(uploadPart(db, bucket, token, s.file_id, 1, 5, new ArrayBuffer(5)), 404);
	await rejects(uploadLinkInfo(db, token, now), 404);
});

test('missing folder: start refuses, finished upload falls back to My Drive', async () => {
	const { db, bucket, token, now } = await setup();
	const s = await startUpload(db, bucket, token, { name: 'x', size: 5, mime: '', uploader: '' }, now);
	const part = await uploadPart(db, bucket, token, s.file_id, 1, 5, new ArrayBuffer(5));
	await db.prepare("UPDATE drive_folders SET trashed_at = 5 WHERE id = 'fld_a'").run();
	const done = await completeUpload(db, bucket, token, s.file_id, [part], now);
	const file = await db.prepare('SELECT folder_id FROM drive_files WHERE id = ?').bind(done.id).first<{ folder_id: string }>();
	assert.equal(file?.folder_id, '');
	await rejects(startUpload(db, bucket, token, { name: 'y', size: 5, mime: '', uploader: '' }, now), 410);
});

test('owner can only create links into their own live folders', async () => {
	const { db, now } = await setup();
	await rejects(createUploadLink(db, 'someone-else', parseLinkOptions({ folder_id: 'fld_a', max_file_mb: 10, window_hours: 1 }), now), 404);
	const root = await createUploadLink(db, 'owner', parseLinkOptions({ max_file_mb: 10, window_hours: 1 }), now);
	assert.match(root.token, /^[0-9a-f]{24}$/);
	assert.equal(root.expires_at, now + 3600_000);
});

test('one-request uploads for scripts', async () => {
	const { db, bucket, objects, token, now } = await setup({ max_files: 1 });
	const opts = { name: 'notes.txt', mime: 'text/plain', uploader: 'bot' };
	await rejects(uploadSmallFile(db, bucket, token, opts, 0, new ArrayBuffer(0), now), 411);
	await rejects(uploadSmallFile(db, bucket, token, opts, 11 * MB, new ArrayBuffer(0), now), 413);
	// Declared length that doesn't match the body is caught at complete, and the slot comes back.
	await rejects(uploadSmallFile(db, bucket, token, opts, 10, new ArrayBuffer(7), now), 400);
	assert.equal((await uploadLinkInfo(db, token, now)).remaining, 1);
	const done = await uploadSmallFile(db, bucket, token, opts, 7, new ArrayBuffer(7), now);
	assert.equal(objects.get(`drive/owner/${done.id}`), 7);
	assert.equal((await uploadLinkInfo(db, token, now)).status, 'full');
});
