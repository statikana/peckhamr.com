import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openSqlite } from '../platform/sqlite.ts';
import { cut } from './extract.ts';
import { fileSource, replacePassages, type Passage } from './store.ts';
import { readWhole, tokensIn } from './whole.ts';

async function shelf(files: Record<string, Array<Partial<Passage>>>) {
	const db = openSqlite(':memory:', { migrate: ['index'] });
	for (const [name, pieces] of Object.entries(files)) await db.batch(await replacePassages(db, fileSource(name), pieces.map((p) => ({ kind: 'pdf', title: name, course: '', place: '', at: 0, body: '', ...p }))));
	return { db, read: (...names: string[]) => readWhole(db, names.map(fileSource)) };
}

test('a page that was cut is whole again, and its numbers point to pages', async () => {
	const page = Array.from({ length: 700 }, (_, i) => `word${i}`).join(' ');
	const pieces = cut(page);
	assert.ok(pieces.length > 2);
	const { read } = await shelf({ 'a.pdf': [...pieces.map((body) => ({ place: 'p. 1', at: 1, body })), { place: 'p. 2', at: 2, body: 'The end of it.' }] });
	const { text, parts } = (await read('a.pdf'))!;
	assert.equal(text, `a.pdf (PDF):\n\n[1] p. 1\n${page}\n\n[2] p. 2\nThe end of it.`);
	assert.deepEqual(parts.map((p) => [p.n, p.id, p.place, p.at, p.text.length]), [[1, 'a.pdf', 'p. 1', 1, 700], [2, 'a.pdf', 'p. 2', 2, 14]]);
});

test('minutes of a lecture, which overlap, aren’t said twice; the same words by chance stay', async () => {
	const { read } = await shelf({ talk: [
		{ kind: 'transcript', place: '0:00', at: 0, body: 'So today we begin. And that is why the photons bunch.' },
		{ kind: 'transcript', place: '1:00', at: 60, body: 'And that is why the photons bunch. Now the dip.' },
		{ kind: 'transcript', place: '2:00', at: 120, body: 'dip. Good.' }
	] });
	assert.equal((await read('talk'))!.text, 'talk (lecture recording, transcribed):\n\n[1] 0:00\nSo today we begin. And that is why the photons bunch.\n\n[2] 1:00\nNow the dip.\n\n[3] 2:00\ndip. Good.');
});

test('a few files go by name, numbered through; too much isn’t read at all', async () => {
	const { read } = await shelf({ 'hw 10.pdf': [{ body: 'ten' }], 'hw 9.pdf': [{ body: 'nine' }], 'book.pdf': Array.from({ length: 200 }, (_, i) => ({ place: `p. ${i}`, at: i, body: 'something about photons. '.repeat(40) })) });
	assert.equal((await read('hw 10.pdf', 'hw 9.pdf'))!.text, 'hw 9.pdf (PDF):\n\n[1]\nnine\n\n---\n\nhw 10.pdf (PDF):\n\n[2]\nten');
	assert.equal(await read('book.pdf'), null);
	assert.equal(await read('nothing'), null);
});

test('an 80-minute lecture fits, and numbers count for more than words', async () => {
	// 150 words a minute, as a lecture is spoken.
	const minute = 'so what we want to show here is that the photons always leave through the same port of the beam splitter and '.repeat(7);
	const { read } = await shelf({ talk: Array.from({ length: 80 }, (_, i) => ({ kind: 'transcript' as const, place: `${i}:00`, at: i * 60, body: `${i} ${minute}` })) });
	assert.equal((await read('talk'))!.parts.length, 80);
	assert.ok(tokensIn('0.4931 12.5') > 2 * tokensIn('photons bunch'));
});
