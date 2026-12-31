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

/**
 * Search and ranking are measured on real questions (scripts/search-eval.ts), and the prompts were
 * tuned on them. So this is, word for word, what a question about everything sends. If it has to
 * change, measure before and after.
 */
test('what a plain question sends to the rig’s models, word for word', async () => {
	const db = await material();
	const sent: string[] = [];
	const model = (async (url: string, init: RequestInit) => {
		const { model, messages, input, ...rest } = JSON.parse(String(init.body));
		sent.push([`${url.split('/api/')[1]} ${model} ${JSON.stringify(rest)}`, ...(input ?? messages.map((m: { role: string; content: string; images?: string[] }) => `${m.role}${m.images ? ' with a picture' : ''}: ${m.content}`))].join('\n'));
		if (input) return Response.json({ embeddings: input.map(() => Array(DIMS).fill(1)) });
		if (rest.stream) return new Response('{"message":{"content":"They bunch [1]."}}\n{"done":true}\n');
		return Response.json({ message: { content: rest.format.properties.best ? '{"best":[2]}' : '{"question":"Why do two photons leave a beam splitter together?","searches":["Hong-Ou-Mandel","photon bunching"]}' } });
	}) as unknown as typeof fetch;
	await embedPending(db, 1000, model);
	const asking = async (asked: Parameters<typeof ask>[1]) => {
		sent.length = 0;
		await read(ask(db, asked, undefined, model));
		return sent;
	};

	const PLAN = 'chat vault {"think":false,"stream":false,"format":{"type":"object","properties":{"question":{"type":"string"},"searches":{"type":"array","items":{"type":"string"},"maxItems":3}},"required":["question","searches"]},"options":{"temperature":0,"num_predict":200}}';
	const RANK = (n: number) => `chat vault {"think":false,"stream":false,"format":{"type":"object","properties":{"best":{"type":"array","items":{"type":"integer","minimum":1,"maximum":${n}},"maxItems":10}},"required":["best"]},"options":{"temperature":0,"num_predict":200}}`;
	const LOOK_UP = ['Why do two photons leave a beam splitter together?', 'Hong-Ou-Mandel', 'photon bunching'].map(
		(q) => `embed qwen3-embedding:0.6b {"dimensions":512,"truncate":true}\nInstruct: Given a student’s question, retrieve passages from course material, notes and documents that help answer it\nQuery: ${q}`
	);
	const WRITE = `chat vault {"think":false,"stream":true,"options":{"temperature":0.2,"num_predict":2500}}
system: You answer a University of Michigan student's questions from their own material, given below as numbered passages: class notes, lecture slides and recordings, homework, exams, solutions, syllabi and other files.
- Use the passages. Cite them like [2] right after what comes from them. Cite only passages you used, never a number that isn't below.
- If they don't answer the question, say so in the first sentence. You may then add what you know, clearly marked as not from their material.
- If passages disagree, say so, and which is which (an official solution or slide over a transcript).
- Transcripts and OCR have mistakes ("shore noise" is shot noise): read them for what was meant.
- Be direct and compact: the answer first, then the reasoning or derivation if it helps. Obsidian Markdown; math as $...$ and $$...$$. No emoji.`;

	assert.deepEqual(await asking({ question: 'why do photons bunch?' }), [
		`${PLAN}
user: A student asks: "why do photons bunch?"

Give "question": the same question, complete by itself. And "searches": up to 3 short searches (1 to 5 words) for their course material and files, with the technical terms a textbook or lecture would use.`,
		...LOOK_UP,
		`${RANK(6)}
user: Passages from a student's course material:

[1] Beam splitters (Hong-Ou-Mandel effect)
Two identical photons always leave through the same port.

[2] 2026-11-09 lecture.mp4 (12:00)
And the photons bunch, they come out together, that is the dip.

[3] 2026-11-09 lecture.mp4 (10:00)
So before that we had one photon in each input.

[4] Beam splitters (Other)
Something else that is long enough here.

[5] Circuits (RC circuits)
The time constant is tau = RC, measured in seconds.

[6] 2026-11-09 lecture.mp4 (14:00)
The coincidences go to zero.

===

Question: Why do two photons leave a beam splitter together?

Which passages help answer it? Give their numbers, the most useful first: the ones that state the answer before the ones that only touch the topic. Leave out passages that don't help. At most 10.`,
		`${WRITE}
user: Passages from my material:

[1] 2026-11-09 lecture.mp4, 12:00 (lecture recording, transcribed)
So before that we had one photon in each input. And the photons bunch, they come out together, that is the dip. The coincidences go to zero.

---

[2] Beam splitters, Hong-Ou-Mandel effect (their notes)
Two identical photons always leave through the same port.

---

[3] 2026-11-09 lecture.mp4, 10:00 (lecture recording, transcribed)
So before that we had one photon in each input. And the photons bunch, they come out together, that is the dip.

---

[4] Beam splitters, Other (their notes)
Something else that is long enough here.

---

[5] Circuits, RC circuits (their notes)
The time constant is tau = RC, measured in seconds.

---

[6] 2026-11-09 lecture.mp4, 14:00 (lecture recording, transcribed)
And the photons bunch, they come out together, that is the dip. The coincidences go to zero.

===

My question: why do photons bunch?`
	]);

	const long = 'It takes either way. '.repeat(200);
	const before = [
		{ question: 'too long ago', answer: 'x' },
		{ question: 'what does one photon do?', answer: long },
		{ question: 'and two?', answer: 'They bunch [1].' }
	];
	const followUp = await asking({ question: 'and in class?', before });
	assert.equal(
		followUp[0],
		`${PLAN}
user: Earlier in this conversation:
Q: what does one photon do?
A: ${long.slice(0, 600)}

Q: and two?
A: They bunch [1].

A student asks: "and in class?"

Give "question": the same question, complete by itself (say what words like "it" or "the other one" refer to). And "searches": up to 3 short searches (1 to 5 words) for their course material and files, with the technical terms a textbook or lecture would use.`
	);
	assert.deepEqual(followUp.slice(1, 4), LOOK_UP);
	assert.ok(followUp[5].startsWith(`${WRITE}\nuser: what does one photon do?\nassistant: ${long.slice(0, 3000)}\nuser: and two?\nassistant: They bunch [1].\nuser: Passages from my material:\n\n[1] 2026-11-09 lecture.mp4, 12:00`));
	assert.ok(followUp[5].endsWith('\n\n===\n\nMy question: and in class?'));
	db.close();
});
