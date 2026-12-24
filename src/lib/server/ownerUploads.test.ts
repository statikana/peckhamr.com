import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STALE_PENDING_MS, UPLOAD_PART_BYTES, abortUpload, getKey, releaseAllStale, uploadPart, type MultipartBucket } from './driveKeys.ts';
import { FsBucket } from './node/fsBucket.ts';
import { OWNER_UPLOAD, completeOwnerUpload, startOwnerUpload } from './ownerUploads.ts';
import { createSqliteD1 } from './sqliteD1.ts';

const NOW = 1_800_000_000_000;
const SIZE = UPLOAD_PART_BYTES + 5;

async function setup(t: { after(fn: () => void): void }) {
	const root = mkdtempSync(join(tmpdir(), 'owner-uploads-'));
	const db = createSqliteD1(':memory:', { migrate: ['drive'] });
	const bucket = new FsBucket(root);
	t.after(() => (bucket.close(), db.close(), rmSync(root, { recursive: true, force: true })));
	const mp = bucket as unknown as MultipartBucket;
	const send = async (id: string) => [
		await uploadPart(db, mp, OWNER_UPLOAD, id, 2, 5, new Uint8Array([1, 2, 3, 4, 5]).buffer),
		await uploadPart(db, mp, OWNER_UPLOAD, id, 1, UPLOAD_PART_BYTES, new ArrayBuffer(UPLOAD_PART_BYTES))
	];
	const pending = async () => (await db.prepare('SELECT COUNT(*) AS n FROM drive_upload_pending').first<{ n: number }>())!.n;
	return { root, db, bucket, mp, send, pending };
}

test('a big file arrives in parts and lands in its folder, and completing twice is harmless', async (t) => {
	const { root, db, bucket, mp, send, pending } = await setup(t);
	await db.prepare("INSERT INTO drive_folders (id, parent_id, owner_id, name, color, starred, trashed_at, created_at, updated_at) VALUES ('fld_a', '', 'me', 'Lectures', '', 0, 0, 0, 0)").run();
	const up = await startOwnerUpload(db, mp, 'me', { name: 'lecture.mp4', mime: '', size: SIZE }, NOW);
	assert.equal(up.parts, 2);
	const parts = await send(up.file_id);
	const file = await completeOwnerUpload(db, mp, 'me', up.file_id, 'fld_a', parts, NOW);
	assert.deepEqual(file, { id: up.file_id, name: 'lecture.mp4', mime_type: 'video/mp4', size_bytes: SIZE, folder_id: 'fld_a' });
	assert.deepEqual(await completeOwnerUpload(db, mp, 'me', up.file_id, 'fld_a', parts, NOW), { ...file });
	assert.equal(await pending(), 0);
	assert.deepEqual(readdirSync(join(root, 'multipart')), []);
	const tail = await bucket.get(`drive/me/${up.file_id}`, { range: { offset: UPLOAD_PART_BYTES } });
	assert.deepEqual([...(await tail!.bytes())], [1, 2, 3, 4, 5]);
});

test('a restart between joining and filing does not lose the file', async (t) => {
	const { db, mp, send } = await setup(t);
	const up = await startOwnerUpload(db, mp, 'me', { name: 'a.mov', mime: 'video/quicktime', size: SIZE }, NOW);
	const parts = await send(up.file_id);
	await assert.rejects(completeOwnerUpload(db, mp, 'me', up.file_id, '', parts, NOW, () => Promise.reject(new Error('stopped'))), /stopped/);
	assert.equal((await completeOwnerUpload(db, mp, 'me', up.file_id, 'fld_gone', parts, NOW)).folder_id, '', 'a folder deleted meanwhile means My Drive');
});

test('wrong sizes, missing parts and strangers are refused; cancelled and stale ones are cleared', async (t) => {
	const { root, db, mp, pending } = await setup(t);
	await assert.rejects(startOwnerUpload(db, mp, 'me', { name: 'a', mime: '', size: 0 }, NOW), /Empty/);
	await assert.rejects(startOwnerUpload(db, mp, 'me', { name: 'a', mime: '', size: 1e15 }, NOW), /too big/);
	await assert.rejects(startOwnerUpload(db, { ...mp, createMultipartUpload: mp.createMultipartUpload, capacity: async () => ({ total: 1e12, free: 5e10 }) } as MultipartBucket, 'me', { name: 'a', mime: '', size: SIZE }, NOW), /disk is full/);
	const up = await startOwnerUpload(db, mp, 'me', { name: 'a', mime: '', size: SIZE }, NOW);
	await assert.rejects(uploadPart(db, mp, OWNER_UPLOAD, up.file_id, 1, 10, new ArrayBuffer(10)), /must be/);
	await assert.rejects(completeOwnerUpload(db, mp, 'me', up.file_id, '', [], NOW), /Expected 2/);
	await assert.rejects(getKey(db, OWNER_UPLOAD.token), 'no link can use these uploads');
	await abortUpload(db, mp, OWNER_UPLOAD, up.file_id);
	assert.equal(await pending(), 0);
	await startOwnerUpload(db, mp, 'me', { name: 'b', mime: '', size: SIZE }, NOW);
	assert.equal(await releaseAllStale(db, mp, NOW + STALE_PENDING_MS + 1), 1);
	assert.deepEqual(readdirSync(join(root, 'multipart')), []);
});
