import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pagesInRange } from './pdfjs.ts';

test('page ranges', () => {
	assert.deepEqual(pagesInRange('1-3, 5', 9), [1, 2, 3, 5]);
	assert.deepEqual(pagesInRange('5, 3-1, 2', 9), [5, 1, 2, 3]);
	assert.deepEqual(pagesInRange('0-2, 8-99999999', 9), [1, 2, 8, 9]);
	assert.deepEqual(pagesInRange('x, , 4-', 9), []);
	assert.deepEqual(pagesInRange('12', 9), []);
});
