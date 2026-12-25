import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openSqlite } from '../platform/sqlite.ts';
import { replaceServices } from '../platform/services.ts';
import { cancelBatch, claimJob, releaseJob } from '../runner/queue.ts';
import { readHold, readQueue, releaseGpu, reserveGpu } from './gpu.ts';

const NOW = 1_800_000_000_000;

test('a reservation is a file the rig reads; games come before it', async (t) => {
	const dir = mkdtempSync(join(tmpdir(), 'gpu-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const [held, ask] = [join(dir, 'held'), join(dir, 'reserve.json')];
	replaceServices({ env: { RIG_GPU_HELD: held, RIG_GPU_ASK: ask } });
	assert.equal(await readHold(NOW), null);

	await reserveGpu(99, '  training\n the  bot ', NOW);
	assert.deepEqual(JSON.parse(readFileSync(ask, 'utf8')), { until: NOW + 24 * 3_600_000, why: 'training the bot', since: NOW }, 'a day at most');
	assert.deepEqual(await readHold(NOW), { by: 'reservation', why: 'training the bot', since: NOW, until: NOW + 24 * 3_600_000 });
	assert.equal(await readHold(NOW + 25 * 3_600_000), null, 'over by itself');
	await assert.rejects(reserveGpu(Number.NaN, '', NOW));

	writeFileSync(held, JSON.stringify({ by: 'game', since: NOW }));
	assert.equal((await readHold(NOW))?.by, 'game');
	rmSync(held);

	writeFileSync(ask, JSON.stringify({ pid: 42, why: 'self-play', since: NOW }));
	assert.equal((await readHold(NOW))?.until, null, 'for as long as a program runs');
	await releaseGpu();
	assert.ok(!existsSync(ask));
	await releaseGpu(); // nothing to give back is fine
});

test('the queue says what runs, what waits and for how long', async () => {
	const db = openSqlite(':memory:', { migrate: ['drive'] });
	const add = (id: string, op: string, status: string, more: { claimed?: number; updated?: number; pct?: number; batch?: number; created?: number } = {}) =>
		db
			.prepare("INSERT INTO studio_jobs (id, filename, mime_type, input_r2_key, status, op, summary_json, claimed_at, claimed_by, updated_at, created_at, batch, ticket) VALUES (?, ?, '', '', ?, ?, ?, ?, 'rig', ?, ?, ?, '{\"expires_at\": 9e15}')")
			.bind(id, `${id}.mp4`, status, op, JSON.stringify(more.pct ? { progress_pct: more.pct, progress_what: 'Listening' } : {}), more.claimed ?? 0, more.updated ?? NOW, more.created ?? NOW, more.batch ?? 0)
			.run();
	for (const [i, s] of [40, 50, 600].entries()) await add(`old${i}`, 'transcribe', 'converted', { claimed: NOW - 1e6 - s * 1000, updated: NOW - 1e6 });
	await add('now', 'lecture_notes', 'running', { claimed: NOW - 300_000, pct: 25 });
	await add('b1', 'transcribe', 'queued', { batch: 1 });
	await add('b2', 'transcribe', 'queued', { batch: 1, created: NOW - 5 });
	await add('mine', 'note_photo', 'queued');
	await add('paper', 'tex', 'queued');

	const q = await readQueue(db, NOW);
	assert.deepEqual(q.running.map((j) => [j.id, j.pct, j.what, j.left_s]), [['now', 25, 'Listening', 900]], 'at its own pace: 5 minutes for a quarter');
	assert.deepEqual(q.waiting.map((j) => [j.id, j.left_s]), [['mine', 10], ['b2', 50], ['b1', 50]], 'batches wait behind the rest; the usual time of their kind');
	assert.equal(q.left_s, 900 + 10 + 50 + 50);
	await add('b0', 'transcribe', 'converted', { batch: 1 });
	await add('bad', 'transcribe', 'error', { batch: 1 });
	await add('last week', 'transcribe', 'converted', { batch: 1, updated: NOW - 7 * 86_400_000 });
	assert.deepEqual((await readQueue(db, NOW)).batches, [{ op: 'transcribe', done: 2, total: 4, left_s: 100 }]);

	await releaseJob(db, 'now', 'rig', NOW);
	const back = await db.prepare("SELECT status, attempts, claimed_by, summary_json FROM studio_jobs WHERE id = 'now'").first();
	assert.deepEqual({ ...back }, { status: 'queued', attempts: 0, claimed_by: '', summary_json: '{}' });
	await assert.rejects(releaseJob(db, 'now', 'rig', NOW), /not running/);
	assert.equal(await cancelBatch(db, NOW), 2);
	assert.equal((await claimJob(db, 'rig', ['lecture_notes'], NOW))?.job.id, 'now', 'and it can be picked up again');
	db.close();
});
