import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SendError } from '../cosmo/sendParts.ts';
import { keepAt, watched } from './keepAt.ts';

const settle = () => new Promise((r) => setImmediate(r));

test('it is begun again until it works, and hears how often it failed', async (t) => {
	t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
	const lost: number[] = [];
	let tries = 0;
	const done = keepAt(async () => { if (++tries < 4) throw new TypeError('Load failed'); }, new AbortController().signal, (n) => lost.push(n));
	for (let i = 0; i < 3; i++) (await settle(), t.mock.timers.tick(15_000));
	await done;
	assert.deepEqual([tries, lost], [4, [1, 2, 3]]);
});

test('what the site refuses is final', async () => {
	let tries = 0;
	await assert.rejects(keepAt(async () => { tries++; throw new SendError('No', true); }, new AbortController().signal), /No/);
	assert.equal(tries, 1);
});

test('back online, the attempt that may be dead is dropped for a new one; its end is the end', async (t) => {
	const page = new EventTarget();
	for (const f of ['addEventListener', 'removeEventListener'] as const) {
		const had = Object.getOwnPropertyDescriptor(globalThis, f);
		Object.defineProperty(globalThis, f, { configurable: true, value: page[f].bind(page) });
		t.after(() => (had ? Object.defineProperty(globalThis, f, had) : Reflect.deleteProperty(globalThis, f)));
	}
	const end = new AbortController();
	let tries = 0;
	const hangs = (s: AbortSignal) => new Promise<void>((_, fail) => (tries++, s.addEventListener('abort', () => fail(s.reason))));
	const done = keepAt(hangs, end.signal, () => assert.fail('nothing was lost'));
	page.dispatchEvent(new Event('online'));
	await settle();
	assert.equal(tries, 2);
	end.abort();
	await done;
	assert.equal(tries, 2);
});

test('a connection that says nothing for too long ends', async () => {
	const silent = new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('{}\n')) }));
	await assert.rejects(watched(silent, 20).text(), /Nothing came/);
	assert.equal(await watched(new Response('all of it'), 20).text(), 'all of it');
});
