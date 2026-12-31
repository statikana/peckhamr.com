import assert from 'node:assert/strict';
import test from 'node:test';
import { ModelAway, reply, replyAs, writing } from './model.ts';

const answers = (make: (body: any, url: string) => Response) => {
	const asked: any[] = [];
	const fetcher = (async (url: string, init: RequestInit) => {
		const body = JSON.parse(String(init.body));
		asked.push(body);
		return make(body, url);
	}) as unknown as typeof fetch;
	return { asked, fetcher };
};
const says = (content: string) => Response.json({ message: { content } });

test('a question, a conversation with a picture, and an answer in a given shape', async () => {
	const { asked, fetcher } = answers((b) => says(b.format ? '{"n":3}' : 'Hi'));
	assert.equal(await reply({ messages: 'Hello', most: 10, fetcher }), 'Hi');
	assert.deepEqual(asked[0], { model: 'vault', think: false, stream: false, messages: [{ role: 'user', content: 'Hello' }], options: { temperature: 0, num_predict: 10 } });
	const shape = { type: 'object', properties: { n: { type: 'integer' } } };
	const talk = [{ role: 'user' as const, content: 'How many?', images: ['aGk='] }];
	assert.deepEqual(await replyAs<{ n: number }>(shape, { messages: talk, most: 5, temperature: 0.2, fetcher }), { n: 3 });
	assert.deepEqual([asked[1].format, asked[1].messages, asked[1].options.temperature], [shape, talk, 0.2]);
	await assert.rejects(replyAs(shape, { messages: 'x', most: 1, fetcher: answers(() => says('{"n":')).fetcher }), SyntaxError);
});

test('it writes in pieces, however the network cuts them', async () => {
	const { fetcher } = answers(() => {
		const parts = ['{"message":{"content":"Éen "}}\n{"mess', 'age":{"content":"twee"}}\n', '\n{"done":true}\n'];
		return new Response(new ReadableStream({ start: (c) => (parts.forEach((p) => c.enqueue(new TextEncoder().encode(p))), c.close()) }));
	});
	const got: string[] = [];
	for await (const t of writing({ messages: 'x', most: 9, fetcher })) got.push(t);
	assert.deepEqual(got, ['Éen ', 'twee']);
	const broke = writing({ messages: 'x', most: 9, fetcher: answers(() => new Response('{"error":"out of memory"}\n')).fetcher });
	await assert.rejects(broke.next(), /stopped: out of memory/);
});

test('away is told apart from stopped by who asked', async () => {
	const down = (async () => {
		throw new TypeError('fetch failed');
	}) as unknown as typeof fetch;
	await assert.rejects(reply({ messages: 'x', most: 1, fetcher: down }), (e) => e instanceof ModelAway && /paused while a game/.test(e.message));
	await assert.rejects(reply({ messages: 'x', most: 1, fetcher: answers(() => new Response('', { status: 503 })).fetcher }), ModelAway);
	await assert.rejects(reply({ messages: 'x', most: 1, fetcher: answers(() => new Response('', { status: 500 })).fetcher }), (e) => e instanceof ModelAway && /answered 500/.test(e.message));
	const stop = new AbortController();
	stop.abort();
	await assert.rejects(reply({ messages: 'x', most: 1, signal: stop.signal, fetcher: down }), (e) => !(e instanceof ModelAway));
});
