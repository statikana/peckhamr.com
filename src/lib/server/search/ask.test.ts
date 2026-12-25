import assert from 'node:assert/strict';
import test from 'node:test';
import { sectionsOf } from '../../notes/sections.ts';
import { openSqlite } from '../platform/sqlite.ts';
import { ask, findPassages, passagesFor } from './ask.ts';
import { fileSource, noteSource, replacePassages } from './store.ts';
import { DIMS, embedPending } from './vectors.ts';

async function material() {
	const db = openSqlite(':memory:', { migrate: ['index'] });
	const note = async (path: string, title: string, md: string) =>
		db.batch(await replacePassages(db, noteSource(path), sectionsOf(md).map((s) => ({ kind: 'note' as const, title, course: path.split('/')[0], place: s.heading, at: 0, body: s.body }))));
	await note('quantum/hom.md', 'Beam splitters', '## Hong-Ou-Mandel effect\nTwo identical photons always leave through the same port.\n## Other\nSomething else that is long enough here.');
	await note('physics/rc.md', 'Circuits', '## RC circuits\nThe time constant is tau = RC, measured in seconds.');
	await note('quantum/index.md', 'Index', '## Connected notes on photons\n- [[quantum/hom#Hong-Ou-Mandel effect|Hong-Ou-Mandel, photon bunching, photons]] see\n- [[quantum/hom|more photons]]');
	await db.batch(
		await replacePassages(db, fileSource('fil_rec'), [
			{ kind: 'transcript', title: '2026-11-09 lecture.mp4', course: 'quantum', place: '10:00', at: 600, body: 'So before that we had one photon in each input.' },
			{ kind: 'transcript', title: '2026-11-09 lecture.mp4', course: 'quantum', place: '12:00', at: 720, body: 'And the photons bunch, they come out together, that is the dip.' },
			{ kind: 'transcript', title: '2026-11-09 lecture.mp4', course: 'quantum', place: '14:00', at: 840, body: 'The coincidences go to zero.' }
		])
	);
	return db;
}

/** The rig's models, faked: every text's vector is the same, the ranking picks `best`, the answer is fixed. */
function rig(best: number[]) {
	const asked: any[] = [];
	const model = (async (url: string, init: RequestInit) => {
		const body = JSON.parse(String(init.body));
		if (url.endsWith('/api/embed')) return Response.json({ embeddings: body.input.map(() => Array(DIMS).fill(1)) });
		asked.push(body);
		if (body.stream) return new Response('{"message":{"content":"They bunch "}}\n{"mess' + 'age":{"content":"[1]."}}\n{"done":true}\n');
		return Response.json({ message: { content: body.format.properties.best ? JSON.stringify({ best }) : '{"question":"Why do two photons leave a beam splitter together?","searches":["Hong-Ou-Mandel","photon bunching"]}' } });
	}) as unknown as typeof fetch;
	return { asked, model };
}
const read = async (s: ReadableStream<Uint8Array>) => (await new Response(s).text()).trim().split('\n').map((l) => JSON.parse(l));

test('answers from everything, with numbered sources that say where', async () => {
	const db = await material();
	const { asked, model } = rig([1]);
	assert.deepEqual(await embedPending(db, 1000, model), { made: 7, left: 0 });
	const kept: unknown[] = [];
	const lines = await read(ask(db, { question: 'and for two of them?', before: [{ question: 'what does one photon do?', answer: 'a0' }] }, undefined, model, (q) => kept.push(q)));
	assert.equal(lines[0].state, 'reading');
	const { sources } = lines[1];
	assert.deepEqual([sources[0].n, sources[0].kind, sources[0].id, sources[0].place], [1, 'note', 'quantum/hom.md', 'Hong-Ou-Mandel effect']);
	const recording = sources.find((s: { kind: string; at: number }) => s.kind === 'transcript' && s.at === 720);
	assert.deepEqual([recording.id, recording.title, recording.place], ['fil_rec', '2026-11-09 lecture.mp4', '12:00']);
	assert.ok(!sources.some((s: { id: string }) => s.id === 'quantum/index.md'), 'a list of links is no source');
	assert.equal(lines.slice(2, -1).map((l) => l.text).join(''), 'They bunch [1].');
	assert.deepEqual(lines.at(-1), { done: true });
	const [q] = kept as Array<{ question: string; found: Array<{ source: string }>; outcome: string }>;
	assert.deepEqual([q.question, q.found[0].source, q.outcome], ['Why do two photons leave a beam splitter together?', 'note:quantum/hom.md', 'done'], 'kept as a question that means something by itself');

	const [plan, rank, answer] = asked;
	assert.match(plan.messages[0].content, /what does one photon do\?/, 'the follow-up is made whole from what was asked before');
	assert.match(rank.messages[0].content, /Question: Why do two photons leave a beam splitter together\?/);
	const prompt = answer.messages.at(-1).content as string;
	assert.match(prompt, /^Passages from my material:\n\n\[1\] Beam splitters, Hong-Ou-Mandel effect \(their notes\)\nTwo identical photons/);
	assert.match(prompt, /12:00 \(lecture recording, transcribed\)\nSo before that we had one photon in each input\. And the photons bunch.* The coincidences go to zero\./, 'a recording comes with what was said around it');
	assert.match(prompt, /My question: and for two of them\?$/);
	db.close();
});

test('the ranking decides the order, and what it leaves out comes after', async () => {
	const db = await material();
	const { model } = rig([2]);
	await embedPending(db, 1000, model);
	const plain = (await findPassages(db, 'photons', [], {}, rig([]).model)).map((h) => h.id);
	const ranked = (await findPassages(db, 'photons', [], {}, model)).map((h) => h.id);
	assert.equal(ranked[0], plain[1]);
	assert.deepEqual([...ranked].sort(), [...plain].sort());
	db.close();
});

test('passages for the chat: links that open at the spot, and no big model asked', async () => {
	const db = await material();
	const { asked, model } = rig([1]);
	await embedPending(db, 1000, model);
	const found = await passagesFor(db, 'photons bunch', {}, 5, 'https://x', model);
	assert.equal(asked.length, 0);
	const note = found.find((p) => p.title === 'Beam splitters')!;
	assert.equal(note.link, 'https://x/notes/?note=quantum%2Fhom.md#Hong-Ou-Mandel%20effect');
	const minute = found.find((p) => p.place === '12:00')!;
	assert.deepEqual([minute.link, minute.kind], ['https://x/cosmo/#file=fil_rec&at=720', 'lecture recording, transcribed']);
	assert.match(minute.text, /one photon in each input\. And the photons bunch/);
	assert.deepEqual((await passagesFor(db, 'time constant', { course: 'physics' }, 5, '', model)).map((p) => p.course), ['physics']);
	db.close();
});

test('a copy of the same page is only given once', async () => {
	const db = await material();
	const page = 'Kennedy receiver: displace by minus alpha, then count photons with an on off detector; the error is half e to the minus four n.';
	for (const id of ['fil_a', 'fil_b']) await db.batch(await replacePassages(db, fileSource(id), [{ kind: 'pdf', title: `${id}.pdf`, course: 'quantum', place: 'p. 2', at: 2, body: page + (id === 'fil_b' ? ' (copy)' : '') }]));
	const hits = await findPassages(db, 'Kennedy receiver', [], {}, rig([]).model);
	assert.equal(hits.filter((h) => h.kind === 'pdf').length, 1);
	db.close();
});

test('only one course, or only notes; and what happens when the rig’s AI is away', async () => {
	const db = await material();
	const off = (async () => {
		throw new TypeError('fetch failed');
	}) as unknown as typeof fetch;
	assert.match((await read(ask(db, { question: 'x' }, undefined, off)))[0].error, /paused while a game/);
	const sources = async (scope: { course?: string; notesOnly?: boolean }) => [...new Set((await findPassages(db, 'photons time constant', [], scope, off)).map((h) => h.source))].sort();
	assert.deepEqual(await sources({ course: 'physics' }), ['note:physics/rc.md'], 'found by words, without the AI');
	assert.deepEqual(await sources({ course: 'quantum' }), ['file:fil_rec', 'note:quantum/hom.md']);
	assert.deepEqual(await sources({ course: 'quantum', notesOnly: true }), ['note:quantum/hom.md']);
	assert.deepEqual(await findPassages(db, '???', [], {}, off), []);
	db.close();
});
