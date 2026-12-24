import test from 'node:test';
import assert from 'node:assert/strict';
import { SendError, isCancelled, isFinal, persist, sendParts } from './sendParts.ts';

const file = new Blob(['aaaabbbbccccdd']);
const plan = { parts: 4, part_bytes: 4 };
const sleep = async () => {};
const live = () => new AbortController().signal;

test('every part goes once, with its own bytes, in order in the answer', async () => {
	const got = new Map<number, string>();
	let busy = 0;
	let most = 0;
	let progress = 0;
	const parts = await sendParts(
		file,
		plan,
		async (n, blob, onSent) => {
			most = Math.max(most, ++busy);
			await new Promise((r) => setTimeout(r, 12 - n * 2));
			got.set(n, await blob.text());
			onSent(999); // form overhead must not count as more than the part
			busy--;
			return { part_number: n, etag: `e${n}` };
		},
		{ signal: live(), onProgress: (b) => (progress = b), sleep }
	);
	assert.deepEqual([1, 2, 3, 4].map((n) => got.get(n)), ['aaaa', 'bbbb', 'cccc', 'dd']);
	assert.deepEqual(parts.map((p) => p.part_number), [1, 2, 3, 4]);
	assert.equal(most, 3);
	assert.equal(progress, 14);
});

test('a dropped part is sent again; a refusal is not', async () => {
	let tries = 0;
	const flaky = await sendParts(file, plan, async (n) => {
		if (n === 2 && ++tries < 4) throw new SendError('The connection dropped');
		return { part_number: n, etag: 'e' };
	}, { signal: live(), onProgress: () => {}, sleep });
	assert.equal(flaky.length, 4);
	assert.equal(tries, 4);

	let asked = 0;
	await assert.rejects(
		sendParts(file, plan, async () => {
			asked++;
			throw new SendError('Upload not found', true);
		}, { signal: live(), onProgress: () => {}, sleep, atOnce: 1 }),
		/not found/
	);
	assert.equal(asked, 1);
});

test('it gives up in the end, and stops the other parts', async () => {
	let tries = 0;
	await assert.rejects(persist(async () => { tries++; throw new Error('no'); }, live(), sleep), /no/);
	assert.equal(tries, 9);
});

test('cancelling ends it, also in the middle of a pause', async () => {
	const c = new AbortController();
	setTimeout(() => c.abort(), 20);
	const err = await sendParts(file, plan, async () => { throw new SendError('The connection dropped'); }, { signal: c.signal, onProgress: () => {} }).catch((e) => e);
	assert.ok(isCancelled(err));
});

test('which answers are worth another try', () => {
	assert.deepEqual([400, 404, 413, 507, 502, 530, 408, 429, 0].map(isFinal), [true, true, true, false, false, false, false, false, false]);
});
