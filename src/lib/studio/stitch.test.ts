import test from 'node:test';
import assert from 'node:assert/strict';
import { stitchLayout } from './stitch.ts';

const pages = [
	{ w: 1700, h: 2200 },
	{ w: 2200, h: 1700 },
	{ w: 1700, h: 2200 }
];

test('vertical stitch stacks pages and centers narrower ones', () => {
	const v = stitchLayout(pages, 'vertical');
	assert.equal(v.width, 2200);
	assert.equal(v.height, 2200 + 1700 + 2200);
	assert.deepEqual(v.positions, [
		{ x: 250, y: 0 },
		{ x: 0, y: 2200 },
		{ x: 250, y: 3900 }
	]);
});

test('horizontal stitch lines pages up and centers shorter ones', () => {
	const h = stitchLayout(pages, 'horizontal');
	assert.equal(h.width, 1700 + 2200 + 1700);
	assert.equal(h.height, 2200);
	assert.deepEqual(h.positions, [
		{ x: 0, y: 0 },
		{ x: 1700, y: 250 },
		{ x: 3900, y: 0 }
	]);
});

test('empty input gives an empty canvas', () => {
	assert.deepEqual(stitchLayout([], 'horizontal'), { width: 0, height: 0, positions: [] });
});
