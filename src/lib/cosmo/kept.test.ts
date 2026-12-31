import assert from 'node:assert/strict';
import test from 'node:test';
import { fileAt, withNewest } from './kept.ts';

test('what a file is remembered by', () => {
	assert.deepEqual(fileAt('/cosmo/api?action=download&id=fil_1&v=3'), { key: 'fil_1', mine: true });
	assert.deepEqual(fileAt('/cosmo/api/key?token=t&file=fil_2'), { key: 'fil_2', mine: false });
	assert.deepEqual(fileAt('/cosmo/rig/api?op=file&v=9&path=%2Fmnt%2Fa%20b.mp4'), { key: '/mnt/a b.mp4', mine: false });
	for (const src of ['/cosmo/api/key?token=t', '/cosmo/rig/api?op=list&path=a.mp4', '/cosmo/api?action=zip&id=x', '/cosmo/api', 'blob:x']) assert.equal(fileAt(src), null, src);
});

test('the oldest make room', () => {
	let all: Record<string, { at: number; n: number }> = {};
	for (let i = 0; i < 5; i++) all = withNewest(all, `f${i}`, { at: i, n: 1 }, 3);
	all = withNewest(all, 'f2', { at: 9, n: 2 }, 3);
	assert.deepEqual(Object.keys(all), ['f2', 'f4', 'f3']);
});
