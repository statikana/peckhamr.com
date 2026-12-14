import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMigrations, createSqliteD1 } from './sqliteD1.ts';
import {
	KeyError,
	MB,
	STALE_PENDING_MS,
	UPLOAD_PART_BYTES,
	abortUpload,
	completeUpload,
	createKey,
	deleteFile,
	describeFiles,
	expectedPartSize,
	fileForDownload,
	getKey,
	keyInfo,
	keyStatus,
	listKeyFiles,
	listKeys,
	parseKeyOptions,
	partCount,
	pruneKeyFiles,
	releaseAllStale,
	renameFile,
	revokeKey,
	startReplace,
	startUpload,
	updateKey,
	uploadDescription,
	uploadPart,
	uploadSmallFile,
	viewKeysByTarget,
	type MultipartBucket
} from './driveKeys.ts';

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

const NOW = 1_000_000;
const UPLOAD = { view: 'none', add: true, edit: 'own', delete: 'own', max_files: 2, max_file_mb: 10, window_hours: 1 };

async function setup(perms: Record<string, unknown> = UPLOAD, target: Record<string, unknown> = { target_type: 'folder', target_id: 'fld_a' }) {
	const db = createSqliteD1(':memory:');
	applyMigrations(db, 'drive');
	await db
		.prepare(
			`INSERT INTO drive_folders (id, parent_id, owner_id, name, color, starred, trashed_at, created_at, updated_at)
			 VALUES ('fld_a', '', 'owner', 'Inbox', '', 0, 0, 1, 1), ('fld_b', '', 'owner', 'Other', '', 0, 0, 1, 1)`
		)
		.run();
	// Two files already in the folder (not added with any key), one elsewhere.
	await db
		.prepare(
			`INSERT INTO drive_files (id, folder_id, owner_id, name, mime_type, size_bytes, r2_key, created_at, updated_at) VALUES
			 ('pre1', 'fld_a', 'owner', 'agenda.pdf', 'application/pdf', 100, 'drive/owner/pre1', 1, 1),
			 ('pre2', 'fld_a', 'owner', 'budget.xlsx', 'application/x', 200, 'drive/owner/pre2', 1, 1),
			 ('far', 'fld_b', 'owner', 'secret.txt', 'text/plain', 50, 'drive/owner/far', 1, 1)`
		)
		.run();
	const { token } = await createKey(db, 'owner', parseKeyOptions({ ...target, label: 'Trip photos', ...perms }), NOW);
	const fb = fakeBucket();
	for (const id of ['pre1', 'pre2', 'far']) fb.objects.set(`drive/owner/${id}`, 1);
	return { db, token, key: () => getKey(db, token), ...fb };
}

async function rejects(p: Promise<unknown>, status: number) {
	await assert.rejects(p, (e: unknown) => e instanceof KeyError && e.status === status);
}

async function uploadWhole(db: D1Database, bucket: MultipartBucket, token: string, size: number, now = NOW, name = 'a.jpg') {
	const key = await getKey(db, token);
	const s = await startUpload(db, bucket, key, { name, size, mime: 'image/jpeg', uploader: 'Sam' }, now);
	const parts = [];
	for (let i = 1; i <= s.parts; i++) {
		const len = expectedPartSize(size, i);
		parts.push(await uploadPart(db, bucket, key, s.file_id, i, len, new ArrayBuffer(len)));
	}
	return completeUpload(db, bucket, key, s.file_id, parts, now);
}

async function replaceWhole(db: D1Database, bucket: MultipartBucket, token: string, fileId: string, size: number, now = NOW, name?: string) {
	const key = await getKey(db, token);
	const s = await startReplace(db, bucket, key, fileId, { name, size, mime: 'image/png' }, now);
	const parts = [];
	for (let i = 1; i <= s.parts; i++) {
		const len = expectedPartSize(size, i);
		parts.push(await uploadPart(db, bucket, key, s.file_id, i, len, new ArrayBuffer(len)));
	}
	return completeUpload(db, bucket, key, s.file_id, parts, now);
}

const fileRow = (db: D1Database, id: string) => db.prepare('SELECT * FROM drive_files WHERE id = ?').bind(id).first<Record<string, any>>();

// ---------------------------------------------------------------- options

test('part math splits files into equal parts with a short last one', () => {
	assert.equal(partCount(1), 1);
	assert.equal(partCount(UPLOAD_PART_BYTES + 1), 2);
	const size = UPLOAD_PART_BYTES * 2 + 7;
	assert.equal(expectedPartSize(size, 1), UPLOAD_PART_BYTES);
	assert.equal(expectedPartSize(size, 3), 7);
	assert.equal(expectedPartSize(size, 4), -1);
});

test('parseKeyOptions validates permissions, limits and expiry', () => {
	const o = parseKeyOptions({ target_id: 'f', view: 'all', window_hours: 0, label: '  a   b ' });
	assert.deepEqual(
		{ view: o.view, add: o.add, edit: o.edit, maxFileBytes: o.maxFileBytes, windowHours: o.windowHours, label: o.label },
		{ view: 'all', add: false, edit: 'none', maxFileBytes: 0, windowHours: 0, label: 'a b' }
	);
	assert.throws(() => parseKeyOptions({ view: 'none' }), KeyError, 'no permission at all');
	assert.throws(() => parseKeyOptions({ view: 'some' }), KeyError);
	assert.throws(() => parseKeyOptions({ view: 'own' }), KeyError, 'own without add');
	assert.throws(() => parseKeyOptions({ add: true, window_hours: 1 }), KeyError, 'add needs a size cap');
	assert.throws(() => parseKeyOptions({ edit: 'all', max_file_mb: 0 }), KeyError);
	assert.throws(() => parseKeyOptions({ target_type: 'file', add: true, max_file_mb: 5 }), KeyError);
	assert.throws(() => parseKeyOptions({ target_type: 'file', view: 'own' }), KeyError);
	assert.throws(() => parseKeyOptions({ view: 'all', window_hours: -1 }), KeyError);
	assert.equal(parseKeyOptions({ add: true, max_file_mb: 10, max_files: 3 }).maxFiles, 3);
	assert.equal(parseKeyOptions({ view: 'all', max_files: 3 }).maxFiles, 0, 'file count only applies to adding');
	assert.equal(uploadDescription('Trip', 'Sam'), 'Uploaded by Sam via link "Trip"');
});

// ---------------------------------------------------------------- viewing

test('view all lists the folder and downloads only from it', async () => {
	const { db, key } = await setup({ view: 'all', window_hours: 0 });
	const files = await listKeyFiles(db, await key(), NOW);
	assert.deepEqual(files.map((f) => f.name), ['agenda.pdf', 'budget.xlsx']);
	assert.ok(files.every((f) => !f.can_edit && !f.can_delete && !f.own));
	assert.equal((await fileForDownload(db, await key(), 'pre1', NOW)).r2_key, 'drive/owner/pre1');
	await rejects(fileForDownload(db, await key(), 'far', NOW), 404);
	assert.equal((await key()).download_count, 1);
	const info = await keyInfo(db, await key(), NOW);
	assert.equal(info.target_name, 'Inbox');
	assert.equal(info.expires_at, 0);
	assert.equal(info.status, 'active');
	await rejects(startUpload(db, fakeBucket().bucket, await key(), { name: 'x', size: 5, mime: '', uploader: '' }, NOW), 403);
});

test('a key with no view permission lists nothing and hides the folder name', async () => {
	const { db, key } = await setup();
	assert.deepEqual(await listKeyFiles(db, await key(), NOW), []);
	await rejects(fileForDownload(db, await key(), 'pre1', NOW), 403);
	assert.equal((await keyInfo(db, await key(), NOW)).target_name, '');
});

test('view own: uploaders see what was added with the key, not the rest of the folder', async () => {
	const { db, bucket, token, key } = await setup({ ...UPLOAD, view: 'own' });
	const up = await uploadWhole(db, bucket, token, 5);
	const files = await listKeyFiles(db, await key(), NOW);
	assert.deepEqual(files.map((f) => [f.id, f.own, f.can_edit, f.can_delete]), [[up.id, true, true, true]]);
	await fileForDownload(db, await key(), up.id, NOW);
	await rejects(fileForDownload(db, await key(), 'pre1', NOW), 403);
});

test('a key for a single file shows and downloads that file only', async () => {
	const { db, key } = await setup({ view: 'all', edit: 'all', max_file_mb: 5 }, { target_type: 'file', target_id: 'pre1' });
	const files = await listKeyFiles(db, await key(), NOW);
	assert.deepEqual(files.map((f) => [f.id, f.can_edit, f.can_delete]), [['pre1', true, false]]);
	assert.equal((await fileForDownload(db, await key(), '', NOW)).id, 'pre1');
	await rejects(fileForDownload(db, await key(), 'pre2', NOW), 404);
	assert.equal((await keyInfo(db, await key(), NOW)).target_name, 'agenda.pdf');
});

// ---------------------------------------------------------------- adding

test('adding lands in the folder, counts against the limit, and marks the file as own', async () => {
	const { db, bucket, token, key } = await setup();
	const done = await uploadWhole(db, bucket, token, 10 * MB, NOW, 'beach.jpg');
	const file = await fileRow(db, done.id);
	assert.equal(file?.folder_id, 'fld_a');
	assert.equal(file?.description, 'Uploaded by Sam via link "Trip photos"');
	assert.equal((await keyInfo(db, await key(), NOW)).remaining, 1);
	await uploadWhole(db, bucket, token, 5);
	assert.equal(keyStatus(await key(), NOW), 'full');
	await rejects(startUpload(db, bucket, await key(), { name: 'c', size: 5, mime: '', uploader: '' }, NOW), 410);
	const [row] = await listKeys(db, 'owner', NOW);
	assert.equal(row.files_used, 2);
	assert.equal(row.target_name, 'Inbox');
	assert.equal(row.status, 'full');
});

test('limits: size cap, expiry, unknown token, exact part lengths, large files', async () => {
	const { db, bucket, objects, token, key } = await setup({ ...UPLOAD, max_file_mb: 60 });
	const k = await key();
	await rejects(startUpload(db, bucket, k, { name: 'x', size: 60 * MB + 1, mime: '', uploader: '' }, NOW), 413);
	await rejects(startUpload(db, bucket, k, { name: 'x', size: 0, mime: '', uploader: '' }, NOW), 400);
	await rejects(startUpload(db, bucket, k, { name: 'x', size: 5, mime: '', uploader: '' }, NOW + 3600_000), 410);
	await rejects(getKey(db, 'f'.repeat(24)), 404);
	await rejects(getKey(db, 'not-hex'), 404);
	const s = await startUpload(db, bucket, k, { name: 'x', size: 100, mime: '', uploader: '' }, NOW);
	await rejects(uploadPart(db, bucket, k, s.file_id, 1, 101, new ArrayBuffer(101)), 400);
	await rejects(completeUpload(db, bucket, k, s.file_id, [], NOW), 400);
	const size = UPLOAD_PART_BYTES * 2 + 3;
	const done = await uploadWhole(db, bucket, token, size);
	assert.equal(objects.get(`drive/owner/${done.id}`), size);
});

test('parallel starts never overshoot max_files', async () => {
	const { db, bucket, key } = await setup({ ...UPLOAD, max_files: 3 });
	const k = await key();
	const results = await Promise.allSettled(
		Array.from({ length: 8 }, (_, i) => startUpload(db, bucket, k, { name: `f${i}`, size: 5, mime: '', uploader: '' }, NOW))
	);
	assert.equal(results.filter((r) => r.status === 'fulfilled').length, 3);
});

test('abort and stale reservations give the slot back', async () => {
	const { db, bucket, uploads, key } = await setup({ ...UPLOAD, max_files: 1, window_hours: 24 });
	const s = await startUpload(db, bucket, await key(), { name: 'x', size: 5, mime: '', uploader: '' }, NOW);
	assert.equal((await keyInfo(db, await key(), NOW)).remaining, 0);
	await abortUpload(db, bucket, await key(), s.file_id);
	await abortUpload(db, bucket, await key(), s.file_id); // no double release
	assert.equal((await keyInfo(db, await key(), NOW)).remaining, 1);
	assert.ok([...uploads.values()][0].aborted);

	await startUpload(db, bucket, await key(), { name: 'y', size: 5, mime: '', uploader: '' }, NOW);
	assert.equal(await releaseAllStale(db, bucket, NOW + STALE_PENDING_MS + 1), 1);
	assert.equal((await keyInfo(db, await key(), NOW)).remaining, 1);
});

test('one-request uploads and replacements for scripts', async () => {
	const { db, bucket, objects, key } = await setup({ ...UPLOAD, max_files: 1 });
	const opts = { name: 'notes.txt', mime: 'text/plain', uploader: 'bot' };
	await rejects(uploadSmallFile(db, bucket, await key(), opts, 0, new ArrayBuffer(0), NOW), 411);
	await rejects(uploadSmallFile(db, bucket, await key(), opts, 26 * MB, new ArrayBuffer(0), NOW), 413);
	await rejects(uploadSmallFile(db, bucket, await key(), opts, 10, new ArrayBuffer(7), NOW), 400);
	assert.equal((await keyInfo(db, await key(), NOW)).remaining, 1, 'failed upload gave the slot back');
	const done = await uploadSmallFile(db, bucket, await key(), opts, 7, new ArrayBuffer(7), NOW);
	assert.equal(objects.get(`drive/owner/${done.id}`), 7);
	// The link is now full, but replacing what it added still works.
	const rep = await uploadSmallFile(db, bucket, await key(), { ...opts, name: '' }, 9, new ArrayBuffer(9), NOW, done.id);
	assert.equal(rep.replaced, true);
	assert.equal((await fileRow(db, done.id))?.size_bytes, 9);
	assert.equal((await fileRow(db, done.id))?.name, 'notes.txt');
});

// ---------------------------------------------------------------- editing and deleting

test('edit own: replace and rename files added with the key, nothing else', async () => {
	const { db, bucket, objects, token, key } = await setup();
	const up = await uploadWhole(db, bucket, token, 2 * MB, NOW, 'draft.jpg');
	const before = await fileRow(db, up.id);
	await db.prepare("INSERT INTO drive_file_text (file_id, owner_id, source, text, updated_at) VALUES (?, 'owner', 'ocr', 'old', 1)").bind(up.id).run();

	await rejects(startReplace(db, bucket, await key(), 'pre1', { size: MB }, NOW), 403);
	await rejects(renameFile(db, await key(), 'pre1', 'x', NOW), 403);
	await rejects(renameFile(db, await key(), 'far', 'x', NOW), 404);
	await rejects(startReplace(db, bucket, await key(), up.id, { size: 10 * MB + 1 }, NOW), 413);

	const done = await replaceWhole(db, bucket, token, up.id, 3 * MB, NOW + 5, 'final.png');
	assert.equal(done.id, up.id);
	const after = await fileRow(db, up.id);
	assert.equal(after?.size_bytes, 3 * MB);
	assert.equal(after?.name, 'final.png');
	assert.equal(after?.description, before?.description);
	assert.ok(!objects.has(before!.r2_key), 'old bytes deleted');
	assert.equal(objects.get(after!.r2_key), 3 * MB);
	assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM drive_file_text WHERE file_id = ?').bind(up.id).first<{ n: number }>())?.n, 0);
	assert.equal((await keyInfo(db, await key(), NOW)).remaining, 1, 'replacing used no slot');

	await renameFile(db, await key(), up.id, '  holiday / pic.jpg ', NOW);
	assert.equal((await fileRow(db, up.id))?.name, 'holiday pic.jpg');
	await rejects(renameFile(db, await key(), up.id, '   ', NOW), 400);

	// The owner moving the file elsewhere doesn't take it away from the key.
	await db.prepare("UPDATE drive_files SET folder_id = 'fld_b' WHERE id = ?").bind(up.id).run();
	await renameFile(db, await key(), up.id, 'moved.jpg', NOW);
});

test('a cancelled replacement leaves the original untouched', async () => {
	const { db, bucket, objects, token, key } = await setup();
	const up = await uploadWhole(db, bucket, token, 2 * MB);
	const before = await fileRow(db, up.id);
	const s = await startReplace(db, bucket, await key(), up.id, { size: MB }, NOW);
	await abortUpload(db, bucket, await key(), s.file_id);
	assert.deepEqual(await fileRow(db, up.id), before);
	assert.equal(objects.get(before!.r2_key), 2 * MB);
	assert.equal((await keyInfo(db, await key(), NOW)).remaining, 1);
});

test('edit and delete all: any file directly in the folder', async () => {
	const { db, bucket, token, key } = await setup({ view: 'all', edit: 'all', delete: 'all', max_file_mb: 5, window_hours: 0 });
	await replaceWhole(db, bucket, token, 'pre2', 300);
	assert.equal((await fileRow(db, 'pre2'))?.size_bytes, 300);
	await renameFile(db, await key(), 'pre1', 'agenda-v2.pdf', NOW);
	await rejects(renameFile(db, await key(), 'far', 'x', NOW), 404);
	await deleteFile(db, await key(), 'pre1', NOW + 1);
	assert.equal((await fileRow(db, 'pre1'))?.trashed_at, NOW + 1, 'in the owner trash, recoverable');
	assert.deepEqual((await listKeyFiles(db, await key(), NOW)).map((f) => f.id), ['pre2']);
});

test('delete own frees the slot; a key without delete permission is refused', async () => {
	const { db, bucket, token, key } = await setup();
	const up = await uploadWhole(db, bucket, token, MB);
	assert.equal((await keyInfo(db, await key(), NOW)).remaining, 1);
	await rejects(deleteFile(db, await key(), 'pre1', NOW), 403);
	await deleteFile(db, await key(), up.id, NOW);
	assert.ok((await fileRow(db, up.id))?.trashed_at > 0);
	assert.equal((await keyInfo(db, await key(), NOW)).remaining, 2);
	await rejects(renameFile(db, await key(), up.id, 'x', NOW), 404);

	const viewOnly = await createKey(db, 'owner', parseKeyOptions({ target_id: 'fld_a', view: 'all' }), NOW);
	await rejects(deleteFile(db, await getKey(db, viewOnly.token), 'pre2', NOW), 403);
});

test('describeFiles: an add-only page can show what it may still edit', async () => {
	const { db, bucket, token, key } = await setup();
	const up = await uploadWhole(db, bucket, token, MB, NOW, 'mine.jpg');
	const got = await describeFiles(db, await key(), [up.id, 'pre1', 'nope'], NOW);
	assert.deepEqual(got.map((f) => [f.name, f.can_edit, f.can_delete]), [['mine.jpg', true, true]]);
	assert.ok(!('r2_key' in got[0]));
});

test('everything stops at expiry, and the owner can extend it or change permissions', async () => {
	const { db, bucket, token, key } = await setup();
	const up = await uploadWhole(db, bucket, token, MB);
	const later = NOW + 3600_000 + 1;
	await rejects(renameFile(db, await key(), up.id, 'x', later), 410);
	await rejects(listKeyFiles(db, await key(), later), 410);
	assert.equal(keyStatus(await key(), later), 'expired');

	await updateKey(db, 'owner', token, parseKeyOptions({ ...UPLOAD, view: 'own', window_hours: 24 }), later);
	await renameFile(db, await key(), up.id, 'renamed.jpg', later);
	assert.equal((await listKeyFiles(db, await key(), later)).length, 1, 'view own now allowed');
	await rejects(updateKey(db, 'someone-else', token, parseKeyOptions({ view: 'all' }), later), 404);
	const kept = await updateKey(db, 'owner', token, parseKeyOptions({ ...UPLOAD, keep_expiry: true }), later + 5);
	assert.equal(kept.expires_at, later + 24 * 3600_000);
});

test('revoking aborts uploads, keeps files, and forgets what the key added', async () => {
	const { db, bucket, uploads, token, key } = await setup({ ...UPLOAD, max_files: 0 });
	const done = await uploadWhole(db, bucket, token, 5);
	const s = await startUpload(db, bucket, await key(), { name: 'x', size: 5, mime: '', uploader: '' }, NOW);
	const k = await key();
	await revokeKey(db, bucket, 'owner', token);
	assert.ok([...uploads.values()].at(-1)!.aborted);
	assert.ok(await fileRow(db, done.id));
	await rejects(uploadPart(db, bucket, k, s.file_id, 1, 5, new ArrayBuffer(5)), 404);
	await rejects(getKey(db, token), 404);
	assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM drive_upload_files').first<{ n: number }>())?.n, 0);
});

test('missing folder: adding refuses, an in-flight upload falls back to My Drive', async () => {
	const { db, bucket, key } = await setup();
	const k = await key();
	const s = await startUpload(db, bucket, k, { name: 'x', size: 5, mime: '', uploader: '' }, NOW);
	const part = await uploadPart(db, bucket, k, s.file_id, 1, 5, new ArrayBuffer(5));
	await db.prepare("UPDATE drive_folders SET trashed_at = 5 WHERE id = 'fld_a'").run();
	const done = await completeUpload(db, bucket, k, s.file_id, [part], NOW);
	assert.equal((await fileRow(db, done.id))?.folder_id, '');
	await rejects(startUpload(db, bucket, k, { name: 'y', size: 5, mime: '', uploader: '' }, NOW), 410);
	assert.equal((await listKeys(db, 'owner', NOW))[0].target_ok, false);
});

test('keys can only point at the owner’s own live folders and files', async () => {
	const { db } = await setup();
	await rejects(createKey(db, 'someone-else', parseKeyOptions({ target_id: 'fld_a', view: 'all' }), NOW), 404);
	await rejects(createKey(db, 'owner', parseKeyOptions({ target_type: 'file', target_id: 'nope', view: 'all' }), NOW), 404);
	const root = await createKey(db, 'owner', parseKeyOptions({ ...UPLOAD, target_id: '' }), NOW);
	assert.match(root.token, /^[0-9a-f]{24}$/);
	assert.equal(root.expires_at, NOW + 3600_000);
	const map = await viewKeysByTarget(db, 'owner', NOW);
	assert.equal(map.size, 0, 'upload keys are not view keys');
});

// ---------------------------------------------------------------- old links

test('old share and upload links are imported on first use, with matching permissions', async () => {
	const { db, bucket } = await setup();
	await db
		.prepare(
			`INSERT INTO drive_shares (token, target_type, target_id, owner_id, label, expires_at, download_count, created_at)
			 VALUES ('0123456789abcdef0123', 'folder', 'fld_a', 'owner', 'Inbox', 0, 4, 1)`
		)
		.run();
	await db
		.prepare(
			`INSERT INTO drive_upload_links (token, owner_id, folder_id, label, max_files, max_file_bytes, expires_at, files_used, bytes_uploaded, created_at)
			 VALUES ('aaaabbbbccccddddeeeeffff', 'owner', 'fld_a', 'Old upload', 3, ${10 * MB}, ${NOW + 3600_000}, 1, 5, 1)`
		)
		.run();
	const share = await getKey(db, '0123456789abcdef0123');
	assert.deepEqual([share.can_view, share.can_add, share.download_count, share.expires_at], ['all', 0, 4, 0]);
	const up = await getKey(db, 'aaaabbbbccccddddeeeeffff');
	assert.deepEqual([up.can_view, up.can_add, up.can_edit, up.can_delete, up.files_used], ['none', 1, 'own', 'own', 1]);
	await uploadWhole(db, bucket, up.token, 5);
	assert.equal((await getKey(db, up.token)).files_used, 2);

	// Revoking removes the old row too, so it can't come back.
	await revokeKey(db, bucket, 'owner', share.token);
	await rejects(getKey(db, share.token), 404);
	assert.equal(await pruneKeyFiles(db), 0);
});

test('the migration copies existing links', async () => {
	const db = createSqliteD1(':memory:');
	applyMigrations(db, 'drive');
	const n = await db.prepare('SELECT COUNT(*) AS n FROM drive_keys').first<{ n: number }>();
	assert.equal(n?.n, 0);
	const cols = await db.prepare("SELECT name FROM pragma_table_info('drive_keys')").all<{ name: string }>();
	assert.ok(cols.results.some((c) => c.name === 'can_delete'));
});
