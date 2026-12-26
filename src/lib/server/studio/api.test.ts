import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMigrations, openSqlite } from '../platform/sqlite.ts';
import { KeyError, createKey, getKey, parseKeyOptions } from '../cosmo/keys.ts';
import { verifyTicket } from '../runner/ticket.ts';
import { tempStore } from '../platform/testStore.ts';
import { buildJobOptions, getJob, jobView, mediaTypeOf, pageJob, saveTarget } from './api.ts';
import { purgeOldJobs, queueJob, saveJobResult } from '../runner/jobs.ts';

const NOW = 5_000_000;

async function setup() {
	const db = openSqlite(':memory:');
	applyMigrations(db, 'drive');
	await db.prepare("INSERT INTO drive_folders (id, parent_id, owner_id, name, created_at, updated_at) VALUES ('inbox', '', 'owner', 'Inbox', 1, 1)").run();
	return { db, ...tempStore() };
}

async function rejects(p: Promise<unknown> | (() => unknown), status: number) {
	if (typeof p === 'function') {
		assert.throws(p as () => unknown, (e: unknown) => e instanceof KeyError && e.status === status);
		return;
	}
	await assert.rejects(p, (e: unknown) => e instanceof KeyError && e.status === status);
}

/** The PC finishing a job: store output and summary as the upload handler does, then save. */
async function finish(db: Database, bucket: FileStore, id: string, summary: Record<string, unknown>, bytes = 1000) {
	await db
		.prepare("UPDATE studio_jobs SET status = 'converted', output_r2_key = ?, output_filename = 'out.mp3', output_mime = 'audio/mpeg', summary_json = ? WHERE id = ?")
		.bind(`studio-jobs/${id}/out`, JSON.stringify(summary), id)
		.run();
	await bucket.put(`studio-jobs/${id}/out`, new ArrayBuffer(bytes));
	return saveJobResult(db, bucket, id, { key: `studio-jobs/${id}/out`, size: bytes, name: 'out.mp3', mime: 'audio/mpeg' }, NOW);
}

test('media types and job options in the shape Studio sends', async () => {
	assert.equal(mediaTypeOf('application/pdf', 'x'), 'photo');
	assert.equal(mediaTypeOf('', 'talk.M4A'), 'audio');
	assert.equal(mediaTypeOf('text/plain', 'a.txt'), null);
	const conv = buildJobOptions('convert', 'video/quicktime', 'clip.mov', 'MP4', { crf: 28, trim_start: 5, evil: 'rm -rf', quality: 90 });
	assert.deepEqual(conv, { media_type: 'video', crf: 28, trim_start: 5, format: 'mp4' }, 'unknown and other-media options dropped');
	assert.deepEqual(buildJobOptions('transcribe', 'audio/mp4', 'lecture.m4a', '', {}), { media_type: 'audio', format: 'm4a', transcribe: true, only_text: true });
	assert.deepEqual(buildJobOptions('ocr', 'image/jpeg', 'scan.jpg', '', { doc_scan: true, crop_rect: { x: 0.1, y: 0, w: 0.5, h: 1, z: 'no' } }), {
		media_type: 'photo',
		doc_scan: true,
		crop_rect: { x: 0.1, y: 0, w: 0.5, h: 1 },
		format: 'jpg',
		transcribe: true,
		only_text: true
	});
	assert.deepEqual(pageJob('video/mp4', 'talk.mp4', { format: 'webm', transcribe: true, burn_subtitles: true, junk: 1 }), {
		op: 'transcribe',
		options: { media_type: 'video', burn_subtitles: true, format: 'webm', transcribe: true }
	});
	assert.equal(pageJob('image/png', 'a.png', { format: 'pdf', transcribe: true }).op, 'ocr');
	assert.equal(pageJob('image/png', 'a.png', { format: 'pdf', transcribe: false }).op, 'convert');
	await rejects(() => buildJobOptions('convert', 'audio/mpeg', 'a.mp3', '', {}), 400);
	await rejects(() => buildJobOptions('convert', 'audio/mpeg', 'a.mp3', 'm p 3', {}), 400);
	await rejects(() => buildJobOptions('ocr', 'audio/mpeg', 'a.mp3', '', {}), 400);
	await rejects(() => buildJobOptions('transcribe', 'image/png', 'a.png', '', {}), 400);
	await rejects(() => buildJobOptions('convert', 'text/plain', 'a.txt', 'pdf', {}), 415);
	await rejects(() => buildJobOptions('nope' as 'ocr', 'image/png', 'a.png', '', {}), 400);
});

test('saving needs the key to be able to add files; the owner picks a folder', async () => {
	const { db } = await setup();
	const convertOnly = await createKey(db, 'owner', parseKeyOptions({ target_id: 'inbox', convert: true, max_file_mb: 50 }), NOW);
	const withAdd = await createKey(db, 'owner', parseKeyOptions({ target_id: 'inbox', convert: true, add: true, max_file_mb: 50 }), NOW);
	const k1 = await getKey(db, convertOnly.token);
	const k2 = await getKey(db, withAdd.token);
	assert.equal(await saveTarget(db, 'owner', k1, false, ''), null, 'not asked: never saves');
	await rejects(saveTarget(db, 'owner', k1, true, ''), 403);
	assert.equal(await saveTarget(db, 'owner', k2, true, 'ignored'), 'inbox', 'a key saves into its own folder');
	assert.equal(await saveTarget(db, 'owner', null, true, ''), '');
	assert.equal(await saveTarget(db, 'owner', null, true, 'inbox'), 'inbox');
	await rejects(saveTarget(db, 'owner', null, true, 'nope'), 404);
	assert.throws(() => parseKeyOptions({ convert: true }), KeyError, 'convert needs a size cap');
	assert.equal(parseKeyOptions({ convert: true, max_file_mb: 10 }).convert, true, 'convert alone is a valid key');
});

test('a key sees only its own jobs; the owner sees theirs', async () => {
	const { db, bucket, has } = await setup();
	const a = await getKey(db, (await createKey(db, 'owner', parseKeyOptions({ target_id: 'inbox', convert: true, max_file_mb: 50 }), NOW)).token);
	const b = await getKey(db, (await createKey(db, 'owner', parseKeyOptions({ target_id: 'inbox', convert: true, max_file_mb: 50 }), NOW)).token);
	const opts = buildJobOptions('transcribe', 'audio/mpeg', 'talk.mp3', '', {});
	const jobA = await queueJob(db, bucket, { ownerId: 'owner', key: a, op: 'transcribe', name: 'talk.mp3', mime: 'audio/mpeg', options: opts, saveFolderId: null, runnerSecret: 's' }, new ArrayBuffer(10), NOW);
	const mine = await queueJob(db, bucket, { ownerId: 'owner', key: null, op: 'convert', name: 'x.mp3', mime: 'audio/mpeg', options: opts, saveFolderId: null, runnerSecret: 's' }, new ArrayBuffer(10), NOW);
	assert.ok(await has(`studio-jobs/${jobA}/in`));
	assert.equal((await getJob(db, jobA, 'owner', a)).id, jobA);
	await rejects(getJob(db, jobA, 'owner', b), 404);
	await rejects(getJob(db, jobA, 'owner', null), 404, );
	await rejects(getJob(db, mine, 'owner', a), 404);
	assert.equal((await getJob(db, mine, 'owner', null)).id, mine);
	await rejects(getJob(db, mine, 'someone-else', null), 404);

	const pending = jobView(await getJob(db, jobA, 'owner', a), '/studio/api', `&key=${a.token}`);
	assert.deepEqual([pending.status, pending.text, pending.download_url], ['queued', '', '']);
	await finish(db, bucket, jobA, { transcript: 'hello world', srt: '1\n00:00 --> 00:01\nhello' });
	const done = jobView(await getJob(db, jobA, 'owner', a), '/studio/api', `&key=${a.token}`);
	assert.equal(done.text, 'hello world');
	assert.equal(done.download_url, `/studio/api?job=${jobA}&download=1&key=${a.token}`);
	assert.equal(done.saved_file_id, '', 'no save asked');
});

test('a saved transcript lands in the key folder as text, counted as added with the key', async () => {
	const { db, bucket, has } = await setup();
	const key = await getKey(db, (await createKey(db, 'owner', parseKeyOptions({ target_id: 'inbox', convert: true, add: true, view: 'own', max_files: 1, max_file_mb: 1 }), NOW)).token);
	const opts = buildJobOptions('transcribe', 'audio/mpeg', 'lecture 3.mp3', '', {});
	const job = await queueJob(db, bucket, { ownerId: 'owner', key, op: 'transcribe', name: 'lecture 3.mp3', mime: 'audio/mpeg', options: opts, saveFolderId: 'inbox', runnerSecret: 's' }, new ArrayBuffer(10), NOW);
	const res = await finish(db, bucket, job, { transcript: 'the lecture text' });
	assert.ok(res?.savedFileId);
	const file = await db.prepare('SELECT * FROM drive_files WHERE id = ?').bind(res!.savedFileId).first<Record<string, any>>();
	assert.deepEqual([file?.name, file?.mime_type, file?.folder_id, file?.size_bytes], ['lecture 3.txt', 'text/plain', 'inbox', 16]);
	assert.ok(await has(file!.r2_key));
	assert.equal((await getKey(db, key.token)).files_used, 1);
	const own = await db.prepare('SELECT token FROM drive_upload_files WHERE file_id = ?').bind(res!.savedFileId).first<{ token: string }>();
	assert.equal(own?.token, key.token);
	assert.equal(await finish(db, bucket, job, { transcript: 'again' }), null, 'saved once');

	// The key is now full: the next result is not saved, and the job says why.
	const job2 = await queueJob(db, bucket, { ownerId: 'owner', key, op: 'convert', name: 'b.mp3', mime: 'audio/mpeg', options: opts, saveFolderId: 'inbox', runnerSecret: 's' }, new ArrayBuffer(10), NOW);
	assert.deepEqual(await finish(db, bucket, job2, {}), { savedFileId: '', error: 'The link has no files left' });
	assert.equal(jobView(await getJob(db, job2, 'owner', key), '', '').save_error, 'The link has no files left');
});

test('saving respects the size cap and a revoked key; the owner saves converted files', async () => {
	const { db, bucket } = await setup();
	const key = await getKey(db, (await createKey(db, 'owner', parseKeyOptions({ target_id: 'inbox', convert: true, add: true, max_file_mb: 1 }), NOW)).token);
	const opts = buildJobOptions('convert', 'audio/mpeg', 'a.wav', 'mp3', {});
	const big = await queueJob(db, bucket, { ownerId: 'owner', key, op: 'convert', name: 'a.wav', mime: 'audio/wav', options: opts, saveFolderId: 'inbox', runnerSecret: 's' }, new ArrayBuffer(10), NOW);
	assert.equal((await finish(db, bucket, big, {}, 2 * 1024 * 1024))?.error, 'The result is bigger than the link allows');

	const gone = await queueJob(db, bucket, { ownerId: 'owner', key, op: 'convert', name: 'a.wav', mime: 'audio/wav', options: opts, saveFolderId: 'inbox', runnerSecret: 's' }, new ArrayBuffer(10), NOW);
	await db.prepare('DELETE FROM drive_keys WHERE token = ?').bind(key.token).run();
	assert.equal((await finish(db, bucket, gone, {}))?.error, 'The link was revoked before the result was ready');

	const owner = await queueJob(db, bucket, { ownerId: 'owner', key: null, op: 'convert', name: 'a.wav', mime: 'audio/wav', options: opts, saveFolderId: '', runnerSecret: 's' }, new ArrayBuffer(10), NOW);
	const res = await finish(db, bucket, owner, {}, 4321);
	const file = await db.prepare('SELECT name, folder_id, size_bytes, description FROM drive_files WHERE id = ?').bind(res!.savedFileId).first<Record<string, any>>();
	assert.deepEqual(file, { name: 'out.mp3', folder_id: '', size_bytes: 4321, description: 'Made in Studio from a.wav' });
});

test('old Studio jobs and their files are purged after a week', async () => {
	const { db, bucket, has } = await setup();
	const opts = buildJobOptions('convert', 'audio/mpeg', 'a.mp3', 'wav', {});
	const old = await queueJob(db, bucket, { ownerId: 'owner', key: null, op: 'convert', name: 'a.mp3', mime: 'audio/mpeg', options: opts, saveFolderId: null, runnerSecret: 's' }, new ArrayBuffer(1), NOW);
	const waiting = await queueJob(db, bucket, { ownerId: 'owner', key: null, op: 'convert', name: 'c.mp3', mime: 'audio/mpeg', options: opts, saveFolderId: null, runnerSecret: 's' }, new ArrayBuffer(1), NOW);
	const fresh = await queueJob(db, bucket, { ownerId: 'owner', key: null, op: 'convert', name: 'b.mp3', mime: 'audio/mpeg', options: opts, saveFolderId: null, runnerSecret: 's' }, new ArrayBuffer(1), NOW + 8 * 86400_000);
	await db.prepare("UPDATE studio_jobs SET status = 'converted' WHERE id = ?").bind(old).run();
	assert.equal(await purgeOldJobs(db, bucket, NOW + 8 * 86400_000), 1);
	assert.ok(!(await has(`studio-jobs/${old}/in`)));
	assert.ok(await has(`studio-jobs/${fresh}/in`));
	assert.ok(await has(`studio-jobs/${waiting}/in`), 'a job still waiting its turn is kept, however old');
	assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM studio_jobs').first<{ n: number }>())?.n, 2);
});

test('a file from Cosmo is copied for the job, so cleaning up never touches the original', async () => {
	const { db, bucket, dir, has } = await setup();
	const original = join(dir, 'lecture.m4a');
	writeFileSync(original, 'sound');
	const options = { ...buildJobOptions('transcribe', '', 'lecture.m4a', '', {}), speed: 1.25 };
	const id = await queueJob(db, bucket, { ownerId: 'owner', key: null, op: 'transcribe', name: 'lecture.m4a', mime: '', options, saveFolderId: null, runnerSecret: 's' }, { path: original }, NOW);
	const row = await db.prepare('SELECT ticket, input_r2_key FROM studio_jobs WHERE id = ?').bind(id).first<{ ticket: string; input_r2_key: string }>();
	const t = JSON.parse(row!.ticket);
	assert.ok(await verifyTicket(t, 's'));
	assert.deepEqual([t.input.bytes, t.input.sha256, t.limits.gpu], [5, createHash('sha256').update('sound').digest('hex'), true]);
	assert.equal(JSON.parse(t.options.studio).speed, 1.25, 'settings with fractions survive the ticket');
	await db.prepare("UPDATE studio_jobs SET status = 'converted' WHERE id = ?").bind(id).run();
	await purgeOldJobs(db, bucket, NOW + 8 * 86400_000);
	assert.ok(!(await has(row!.input_r2_key)) && existsSync(original));
});

