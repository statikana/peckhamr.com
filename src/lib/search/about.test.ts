import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aboutName, aboutOf, isOneThing } from './about.ts';

test('what a question is about, told apart and named', () => {
	assert.deepEqual(aboutOf('note:quantum/a: b\nc.md'), { kind: 'note', id: 'quantum/a: b\nc.md' });
	for (const odd of ['', 'nope', 'file:', 'files:1']) assert.deepEqual(aboutOf(odd), { kind: '', id: '' });
	assert.deepEqual(['', 'notes', 'course:quantum', 'folder:fld_1'].map((a) => aboutName(a, 'Homework')), ['', 'My notes', 'EECS 498', 'Homework']);
	assert.deepEqual(['notes', 'course:quantum', 'file:1', 'folder:1', 'note:a.md'].map(isOneThing), [false, false, true, true, true]);
});
