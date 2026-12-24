import assert from 'node:assert/strict';
import { test } from 'node:test';
import { folderPaths, highlightParts, pastedFile } from './api.ts';

test('folder paths, even around a loop', () => {
	const f = (id: string, parent_id: string, name: string) => ({ id, parent_id, name });
	assert.deepEqual(folderPaths([f('b', 'a', 'archive'), f('a', '', 'Homelab'), f('c', '', 'Duet')]).map((x) => x.path), ['Duet', 'Homelab', 'Homelab/archive']);
	assert.equal(folderPaths([f('x', 'y', 'X'), f('y', 'x', 'Y')]).length, 2);
});

test('snippets highlight every hit and lose no text', () => {
	const parts = highlightParts('one two One', 'one');
	assert.deepEqual(parts, [{ t: 'one', hit: true }, { t: ' two ', hit: false }, { t: 'One', hit: true }]);
	assert.deepEqual(highlightParts('abc', ''), [{ t: 'abc', hit: false }]);
});

test('pasted images get a name of their own; real files keep theirs', () => {
	assert.match(pastedFile(new Blob([], { type: 'image/jpeg' })).name, /^Pasted \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.jpg$/);
	assert.equal(pastedFile(new File([], 'cat.png'), 'cat.png').name, 'cat.png');
});
