import test from 'node:test';
import { noteSource, replacePassages } from '../search/store.ts';
import assert from 'node:assert/strict';
import { sectionsOf } from '../../notes/sections.ts';
import { askNotes, findSections } from './ask.ts';
import { openSqlite } from '../platform/sqlite.ts';

async function notes() {
	const db = openSqlite(':memory:', { migrate: ['index'] });
	const add = async (path: string, title: string, md: string) => {
		await db.prepare('INSERT INTO notes (path, course, title, content, sha256, updated_at) VALUES (?, ?, ?, ?, ?, 0)').bind(path, path.split('/')[0], title, md, '').run();
		await db.batch(await replacePassages(db, noteSource(path), sectionsOf(md).map((s) => ({ kind: 'note' as const, title, course: path.split('/')[0], place: s.heading, at: 0, body: s.body }))));
	};
	await add('quantum/hom.md', 'Beam splitters', '## Hong-Ou-Mandel effect\nTwo identical photons always leave through the same port.\n## Other\nSomething else that is long enough here.');
	await add('physics/rc.md', 'Circuits', '## RC circuits\nThe time constant is tau = RC, measured in seconds.');
	await add('quantum/index.md', 'Index', '## Connected notes on photons\n- [[quantum/hom#Hong-Ou-Mandel effect|Hong-Ou-Mandel, photon bunching, photons]] see\n- [[quantum/hom|more photons]]');
	return db;
}
const read = async (s: ReadableStream<Uint8Array>) => (await new Response(s).text()).trim().split('\n').map((l) => JSON.parse(l));

test('answers from the notes, with numbered sources', async () => {
	const db = await notes();
	const asked: any[] = [];
	const model = (async (_url: string, init: RequestInit) => {
		const body = JSON.parse(String(init.body));
		asked.push(body);
		if (!body.stream) return Response.json({ message: { content: '{"searches":["Hong-Ou-Mandel","photon bunching"]}' } });
		return new Response('{"message":{"content":"They bunch "}}\n{"mess' + 'age":{"content":"[1]."}}\n{"done":true}\n');
	}) as unknown as typeof fetch;
	const lines = await read(askNotes(db, { question: 'why do photons leave together?', before: [{ question: 'q0', answer: 'a0' }] }, undefined, model));
	assert.deepEqual(lines[0].sources[0], { n: 1, path: 'quantum/hom.md', title: 'Beam splitters', heading: 'Hong-Ou-Mandel effect' });
	assert.equal(lines.slice(1, -1).map((l) => l.text).join(''), 'They bunch [1].');
	assert.deepEqual(lines.at(-1), { done: true });
	assert.ok(!lines[0].sources.some((s: { path: string }) => s.path === 'quantum/index.md'), 'a list of links is no source');
	const prompt = asked[1].messages;
	assert.deepEqual(prompt.map((m: any) => m.role), ['system', 'user', 'assistant', 'user']);
	assert.match(prompt[3].content, /^Sections from my notes:\n\n\[1\] Beam splitters > Hong-Ou-Mandel effect\nTwo identical photons/);
	assert.ok(asked.every((a) => a.model === 'vault'));
	db.close();
});

test('says when the rig’s AI is away, and stays within one course', async () => {
	const db = await notes();
	const off = (async () => {
		throw new TypeError('fetch failed');
	}) as unknown as typeof fetch;
	assert.match((await read(askNotes(db, { question: 'x' }, undefined, off)))[0].error, /paused while a game/);
	assert.deepEqual((await findSections(db, ['photons', 'time constant'], 'physics')).map((h) => h.path), ['physics/rc.md']);
	assert.deepEqual(await findSections(db, ['', '???']), []);
	db.close();
});
