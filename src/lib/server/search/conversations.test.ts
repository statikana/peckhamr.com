import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { FileStore } from '../platform/fileStore.ts';
import { openSqlite } from '../platform/sqlite.ts';
import { again, follow, list, remove, start, stop, type AskTurn, type Change, type Conversation } from './conversations.ts';
import { fileSource, replacePassages } from './store.ts';
import { DIMS, embedPending } from './vectors.ts';

const A = 'a'.repeat(16);
const B = 'b'.repeat(16);
const JPEG = { type: 'image/jpeg', bytes: Buffer.from('ffd8ff01', 'hex') };

/** Until all that can happen now has. */
const settle = async () => {
	for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
};

/** Everything Ask needs, with one file in it, and the rig's model played: `say` lets it write a piece, null ends it. */
async function desk(t: TestContext) {
	const dir = mkdtempSync(join(tmpdir(), 'asking-'));
	const site = openSqlite(':memory:', { migrate: ['auth', 'drive'] });
	const index = openSqlite(':memory:', { migrate: ['index'] });
	const files = new FileStore(dir);
	t.after(async () => {
		stop(A), stop(B);
		await settle();
		site.close(), index.close();
		rmSync(dir, { recursive: true });
	});
	const file = async (id: string, name: string, texts: string[]) => {
		await site.prepare("INSERT INTO drive_files (id, owner_id, folder_id, name, mime_type, size_bytes, r2_key, created_at, updated_at) VALUES (?, 'me', '', ?, 'application/pdf', 1, ?, 1, 1)").bind(id, name, `cosmo:${name}`).run();
		if (!texts.length) return;
		await index.batch(await replacePassages(index, fileSource(id), texts.map((body, i) => ({ kind: 'pdf' as const, title: name, course: '', place: `p. ${i + 1}`, at: i + 1, body }))));
		await index.prepare("INSERT INTO indexed_files (file_id, stamp, passages, pages, error, indexed_at) VALUES (?, '', ?, 0, '', 1)").bind(id, texts.length).run();
	};
	await file('fil_1', 'Lecture 1.pdf', ['Two photons leave a beam splitter together.', 'The dip in the coincidences shows it.', 'Lasers have gain, and a threshold.']);

	const asked: any[] = [];
	let away = false;
	let pen: ReadableStreamDefaultController<Uint8Array> | undefined;
	const model = (async (url: string, init: RequestInit) => {
		if (away) throw new TypeError('fetch failed');
		const body = JSON.parse(String(init.body));
		if (url.endsWith('/api/embed')) return Response.json({ embeddings: body.input.map(() => Array(DIMS).fill(1)) });
		asked.push(body);
		if (!body.stream) return Response.json({ message: { content: body.format.properties.best ? '{"best":[1]}' : '{"photo":"A slide on the dip.","question":"Why do two photons bunch?","searches":[]}' } });
		return new Response(
			new ReadableStream({
				start(c) {
					pen = c;
					init.signal?.addEventListener('abort', () => (c.error(init.signal!.reason), (pen = undefined)));
				}
			})
		);
	}) as unknown as typeof fetch;
	await embedPending(index, 100, model); // so that everything in it is found
	const say = async (...pieces: Array<string | null>) => {
		while (!pen) await settle();
		for (const p of pieces) pen.enqueue(new TextEncoder().encode(p === null ? '{"done":true}\n' : `${JSON.stringify({ message: { content: p } })}\n`));
		if (pieces.at(-1) === null) pen = (pen.close(), undefined);
		await settle();
	};
	const stores = { site, index, files };
	return {
		dir, site, index, stores, asked, file, say,
		set away(on: boolean) { away = on; },
		cut: () => (pen = (pen!.error(new TypeError('terminated')), undefined)),
		ask: (id: string, n: number, question: string, more: { about?: string; photo?: typeof JPEG; now?: number } = {}) => start(stores, { id, n, question, about: more.about ?? '', photo: more.photo }, more.now ?? 1000 + n, model),
		again: (id: string, n: number) => again(stores, id, n, 5000, model),
		/** The conversation once nothing is being written in it. */
		turns: async (id: string): Promise<AskTurn[]> => lines(await follow(site, id)).then((l) => play(l))
	};
}
const lines = async (s: ReadableStream<Uint8Array> | null) => (await new Response(s).text()).split('\n').filter(Boolean).map((l) => JSON.parse(l)) as [Conversation, ...Change[]];
/** What a page has after these lines. */
function play([first, ...changes]: [Conversation, ...Change[]]): AskTurn[] {
	for (const { text = '', ...c } of changes) {
		const turn = first.turns.find((t) => t.n === c.n)!;
		Object.assign(turn, c);
		turn.answer += text;
	}
	return first.turns;
}

test('an answer is written to its end with nobody there, and keeps the sources it names', async (t) => {
	const d = await desk(t);
	await d.ask(A, 1, 'why do they bunch?');
	await d.say('They ', 'interfere [2].', null);
	const [turn] = await d.turns(A);
	assert.deepEqual([turn.state, turn.answer, turn.sources.map((s) => [s.n, s.id, s.at])], ['done', 'They interfere [2].', [[2, 'fil_1', 2]]]);
	const row = await d.site.prepare('SELECT state, answer, json_array_length(sources) AS sources FROM ask_turns').first();
	assert.deepEqual({ ...row }, { state: 'done', answer: 'They interfere [2].', sources: 1 });
});

test('whoever comes in halfway gets all there is, then the rest; one who leaves stops nothing', async (t) => {
	const d = await desk(t);
	await d.ask(A, 1, 'why?');
	const first = lines(await follow(d.site, A));
	const gone = (await follow(d.site, A))!.getReader();
	await gone.read();
	await d.say('They ');
	const second = lines(await follow(d.site, A));
	await gone.cancel();
	await d.say('bunch.', null);
	const [one, two] = [await first, await second];
	assert.deepEqual([one[0].turns[0].answer, two[0].turns[0].answer], ['', 'They ']);
	assert.deepEqual(play(one), play(two));
	assert.equal(play(two)[0].state, 'done');
	assert.equal(await follow(d.site, B), null);
});

test('it’s written down every two seconds; what was cut by a restart says so, and can be asked again in place', async (t) => {
	t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
	const d = await desk(t);
	await d.ask(A, 1, 'why?', { about: 'course:quantum' });
	const row = async () => (await d.site.prepare('SELECT state, answer FROM ask_turns').first<{ state: string; answer: string }>())!;
	await d.say('They ');
	assert.equal((await row()).answer, '');
	t.mock.timers.tick(2100);
	await d.say('bunch [1] ');
	assert.deepEqual({ ...(await row()) }, { state: 'writing', answer: 'They bunch [1] ' });
	// The site as it finds the row after a restart: nobody writes it.
	const left = await d.site.prepare('SELECT * FROM ask_turns').first<Record<string, unknown>>();
	stop(A);
	await settle();
	assert.equal((await row()).state, 'stopped');
	await d.site.prepare("UPDATE ask_turns SET state = 'writing', sources = ?").bind(left!.sources).run();

	const [cut] = await d.turns(A);
	assert.deepEqual([cut.state, cut.answer, cut.sources.length], ['failed', 'They bunch [1] ', 0]);
	assert.match(cut.error, /broke off/);
	await d.again(A, 1);
	await d.again(A, 1);
	await d.say('Together.', null);
	const turns = await d.turns(A);
	assert.deepEqual(turns.map((x) => [x.n, x.question, x.about, x.state, x.answer, x.error]), [[1, 'why?', 'course:quantum', 'done', 'Together.', '']]);
	await d.again(A, 1);
	assert.equal((await d.turns(A))[0].answer, 'Together.', 'an answer that’s there isn’t asked for again');
});

test('sent twice is asked once, and two devices don’t write over each other', async (t) => {
	const d = await desk(t);
	await Promise.all([d.ask(A, 1, 'why?'), d.ask(A, 1, 'why?')]);
	await assert.rejects(d.ask(A, 1, 'something else'), /still being answered/);
	await assert.rejects(d.ask(A, 2, 'and then?'), /still being answered/);
	await d.say('Because.', null);
	await d.ask(A, 1, 'why?');
	assert.equal((await d.turns(A)).length, 1);
	assert.equal(d.asked.filter((a) => a.stream).length, 1);
	await assert.rejects(d.ask(A, 1, 'something else'), /went on somewhere else/);
	await assert.rejects(d.ask(A, 3, 'too far'), /went on somewhere else/);
	await assert.rejects(d.ask(B, 2, 'gone'), /was deleted/);
	assert.equal((await list(d.site, {})).asks.length, 1);
});

test('stopped keeps what it had; deleted leaves nothing, not even what was still being written', async (t) => {
	const d = await desk(t);
	await d.ask(A, 1, 'why?');
	await d.say('They ');
	stop(A);
	assert.deepEqual((await d.turns(A)).map((x) => [x.state, x.answer, x.error]), [['stopped', 'They ', '']]);

	await d.ask(B, 1, '', { photo: JPEG });
	await d.say('A slide ');
	assert.deepEqual(readFileSync(join(d.dir, 'ask', B, '1')), JPEG.bytes);
	const watching = lines(await follow(d.site, B));
	await remove(d.stores, B);
	assert.equal(play(await watching)[0].state, 'stopped');
	assert.equal(await follow(d.site, B), null);
	assert.equal(existsSync(join(d.dir, 'ask')), false);
	assert.equal((await d.site.prepare('SELECT COUNT(*) AS n FROM ask_turns').first<{ n: number }>())!.n, 1, 'its turns go with it');
});

test('a photo is looked at twice, says what it was in words, and stays for the next question', async (t) => {
	const d = await desk(t);
	const picture = JPEG.bytes.toString('base64');
	await d.ask(A, 1, '', { photo: JPEG });
	await d.say('Lecture 1 [1].', null);
	const [turn] = await d.turns(A);
	assert.deepEqual([turn.question, turn.whole, turn.photo], ['', 'Where did we cover this? A slide on the dip.', 'image/jpeg']);
	const [plan, , answer] = d.asked;
	assert.deepEqual([plan.messages[0].images, answer.messages.at(-1).images], [[picture], [picture]]);
	assert.match(answer.messages[0].content, /They ask where this was covered/);
	assert.match(answer.messages.at(-1).content, /My question \(the photo is with it\): Where did we cover this\?$/);

	d.asked.length = 0;
	await d.ask(A, 2, 'and who found it?');
	await d.say('Three people.', null);
	const next = d.asked.at(-1);
	assert.deepEqual(next.messages.map((m: { role: string; content: string }) => [m.role, m.content.split('\n').at(-1)]).slice(1), [
		['user', 'Where did we cover this? A slide on the dip.'],
		['assistant', 'Lecture 1 [1].'],
		['user', 'My question (the photo is from earlier): and who found it?']
	]);
	assert.deepEqual(next.messages.at(-1).images, [picture]);
	assert.equal((await d.turns(A))[1].whole, 'Why do two photons bunch?', 'what’s on an earlier photo isn’t part of it');
});

test('about one file: all of it, in order; one that’s new is waited for, one that’s gone says so', async (t) => {
	t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
	const d = await desk(t);
	void d.ask(A, 1, 'summarize this', { about: 'file:fil_1' });
	await settle();
	assert.equal(d.asked.length, 1, 'nothing to plan, search or rank');
	assert.match(d.asked[0].messages[0].content, /questions about their file "Lecture 1.pdf"\. All of it/);
	assert.match(d.asked[0].messages[1].content, /^Lecture 1\.pdf \(PDF\):\n\n\[1\] p\. 1\nTwo photons[^]*\[2\] p\. 2\nThe dip[^]*\[3\] p\. 3\nLasers/);

	await d.file('fil_new', 'New.pdf', []);
	void d.ask(B, 1, 'what is this?', { about: 'file:fil_new' });
	await settle();
	const now = (await follow(d.site, B))!.getReader();
	const [{ about_name, waiting }] = JSON.parse(new TextDecoder().decode((await now.read()).value)).turns;
	assert.equal(about_name, 'New.pdf');
	assert.match(waiting, /hasn’t been read yet/);
	await d.site.prepare("UPDATE drive_files SET trashed_at = 5 WHERE id = 'fil_new'").run();
	t.mock.timers.tick(2100);
	await settle();
	const row = await d.site.prepare('SELECT state, error, about_name FROM ask_turns WHERE conversation = ?').bind(B).first();
	assert.deepEqual({ ...row }, { state: 'failed', error: 'That file isn’t there any more.', about_name: 'New.pdf' });
});

test('the AI away, or gone halfway, is an answer that can be asked for again', async (t) => {
	const d = await desk(t);
	d.away = true;
	await d.ask(A, 1, 'why?');
	assert.match((await d.turns(A))[0].error, /paused while a game/);
	d.away = false;
	await d.again(A, 1);
	await d.say('They ');
	d.cut();
	const [turn] = await d.turns(A);
	assert.deepEqual([turn.state, turn.answer], ['failed', 'They ']);
	assert.match(turn.error, /stopped halfway/);
});

test('earlier ones: newest first, page by page, and found by every word in a question or an answer', async (t) => {
	const d = await desk(t);
	const add = async (id: string, at: number, turns: Array<[string, string]>, about = '') => {
		await d.site.prepare('INSERT INTO ask_conversations VALUES (?, ?)').bind(id, at).run();
		for (const [i, [q, a]] of turns.entries()) await d.site.prepare("INSERT INTO ask_turns (conversation, n, at, question, about, about_name, state, answer) VALUES (?, ?, ?, ?, ?, ?, 'done', ?)").bind(id, i + 1, at, q, about, about && 'Homework 3.pdf', a).run();
	};
	await add('1', 10, [['Why do photons bunch?', `They interfere. ${'So it goes on. '.repeat(20)}Then **Hong, Ou and Mandel** saw the $\\hbar$ dip.`], ['And with a 50% mirror?', 'Then too.']]);
	await add('2', 30, [['Was ist eine Übung?', 'Practice.']], 'file:fil_1');
	await add('3', 20, [['What is a_b?', 'A name.']]);
	const found = async (q: string) => (await list(d.site, { q })).asks.map((a) => a.id);
	assert.deepEqual(await found(''), ['2', '3', '1']);
	assert.deepEqual(await found('HONG mirror'), ['1'], 'one word in the first answer, one in the second question');
	assert.deepEqual(await found('hong übung'), []);
	assert.deepEqual([await found('übung'), await found('homework'), await found('50%'), await found('a_b'), await found('%%')], [['2'], ['2'], ['1'], ['3'], []]);

	const [one] = (await list(d.site, { q: 'photons mandel' })).asks;
	assert.deepEqual([one.title, one.snippet?.startsWith('… '), one.snippet?.endsWith('Then Hong, Ou and Mandel saw the ħ dip.')], ['Why do photons bunch?', true, true]);
	assert.equal(JSON.stringify((await list(d.site, {})).asks).includes('interfere'), false, 'no answers in the list');

	const first = await list(d.site, { limit: 2 });
	assert.deepEqual([first.asks.map((a) => a.id), first.more], [['2', '3'], true]);
	const last = first.asks[1];
	assert.deepEqual(await list(d.site, { limit: 2, after: { at: last.at, id: last.id } }).then((l) => [l.asks.map((a) => a.id), l.more]), [['1'], false]);
});

test('what was asked before answers were kept comes along, with where it was found (migrations/drive/0021_ask.sql)', async (t) => {
	const { site } = await desk(t);
	const asked = (question: string, course: string, found: string) => site.prepare("INSERT INTO questions (at, question, course, found, outcome) VALUES (7, ?, ?, ?, 'done')").bind(question, course, found).run();
	await asked('why?', 'quantum', JSON.stringify([{ source: 'file:fil_1', place: 'p. 12' }, { source: 'note:quantum/notes/week 3.md', place: 'The *dip*' }, { source: 'file:fil_gone', place: '1:02:03' }, { source: 'file:fil_gone', place: '12:34' }]));
	await asked('what?', '', 'not JSON');
	const sql = readFileSync('migrations/drive/0021_ask.sql', 'utf8');
	site.sqlite.exec(sql.slice(sql.indexOf('INSERT INTO ask_conversations')));

	const [what, why] = (await list(site, {})).asks;
	assert.deepEqual([why.title, why.at, why.about, what.title, what.about], ['why?', 7, 'course:quantum', 'what?', '']);
	const [turn] = (await lines(await follow(site, why.id)))[0].turns;
	assert.deepEqual([turn.state, turn.answer], ['unkept', '']);
	assert.deepEqual(turn.sources.map((s) => [s.n, s.kind, s.id, s.title, s.place, s.at]), [
		[1, 'pdf', 'fil_1', 'Lecture 1.pdf', 'p. 12', 12],
		[2, 'note', 'quantum/notes/week 3.md', 'week 3', 'The *dip*', 0],
		[3, 'transcript', 'fil_gone', 'A file that isn’t there any more', '1:02:03', 3723],
		[4, 'transcript', 'fil_gone', 'A file that isn’t there any more', '12:34', 754]
	]);
	assert.deepEqual((await lines(await follow(site, what.id)))[0].turns[0].sources, []);
});
