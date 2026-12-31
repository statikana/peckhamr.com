import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AskSource } from '../server/search/ask.ts';
import { take, type Shown } from './turns.ts';

const source = (n: number): AskSource => ({ n, kind: 'pdf', id: `fil_${n}`, title: `${n}.pdf`, place: 'p. 1', at: 1, text: 'x' });
const turn = (n: number, more: Partial<Shown> = {}): Shown => ({ n, at: 0, question: `q${n}`, whole: '', about: '', about_name: '', photo: '', state: 'done', error: '', read: '', answer: '', sources: [], ...more });

test('all of a conversation goes into what the page has, and what is being sent stays', () => {
	const mine = turn(3, { state: 'looking', sending: true });
	const turns = [turn(1, { answer: 'one' }), mine];
	const first = turns[0];
	take(turns, { id: 'x', turns: [turn(1, { answer: 'one' }), turn(2)] }, () => assert.fail());
	assert.deepEqual(turns.map((t) => t.n), [1, 2, 3]);
	assert.equal(turns[0], first);
	assert.ok(mine.sending);
	take(turns, { id: 'x', turns: [turn(3, { state: 'writing', answer: 'so far' })] }, () => assert.fail());
	assert.deepEqual([mine.sending, mine.state, mine.answer], [false, 'writing', 'so far']);
});

test('sources stay the same list while they only get fewer: another list typesets the answer again', () => {
	const turns = [turn(1, { state: 'writing', sources: [source(1), source(2)] })];
	const had = turns[0].sources;
	take(turns, { n: 1, state: 'done', sources: [source(2)] }, () => assert.fail());
	assert.equal(turns[0].sources, had);
	assert.equal(turns[0].state, 'done');
	take(turns, { n: 1, sources: [source(3)] }, () => assert.fail());
	assert.deepEqual(turns[0].sources.map((s) => s.n), [3]);
});

test('text is handed over, not added; a turn that is not here is let be', () => {
	const turns = [turn(1)];
	const heard: string[] = [];
	take(turns, { n: 1, text: 'word ' }, (t, text) => heard.push(`${t.n}${text}`));
	take(turns, { n: 9, text: 'word ' }, () => assert.fail());
	assert.deepEqual([heard, turns[0].answer], [['1word '], '']);
});
