import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runTask, type TaskState } from './tasks.ts';

test('a task keeps when it began to fail, and forgets it once it works', async (t) => {
	t.mock.method(console, 'error', () => {});
	const s: TaskState = { name: 'x', every: 1, ran: 0, ok: 0, took: 0, error: '', failing: 0, running: false };
	let clock = 100;
	const now = () => (clock += 10);
	const fail = async () => { throw new Error('no disk'); };
	await runTask(s, fail, now);
	const since = s.failing;
	await runTask(s, fail, now);
	assert.deepEqual([s.failing, s.error, s.ok, s.running], [since, 'no disk', 0, false]);
	await runTask(s, async () => {}, now);
	assert.deepEqual([s.failing, s.error, s.ok > 0], [0, '', true]);
	// Still at it: not started twice.
	let runs = 0;
	let end = () => {};
	const slow = () => (runs++, new Promise<void>((r) => (end = r)));
	const first = runTask(s, slow);
	await runTask(s, slow);
	end();
	await first;
	assert.equal(runs, 1);
});
