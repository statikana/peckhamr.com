import test from 'node:test';
import assert from 'node:assert/strict';
import { clock, lineAt, transcriptUrl, type Cue } from './transcript.ts';

test('the line being said', () => {
	const cues: Cue[] = [[2, 'a'], [5, 'b'], [5, 'c'], [9, 'd']];
	assert.deepEqual([0, 2, 4.9, 5, 8.99, 9, 1e6].map((t) => lineAt(cues, t)), [-1, 0, 0, 2, 2, 3, 3]);
	assert.equal(lineAt([], 3), -1);
});

test('only a file of Ryan’s in Cosmo has a transcript', () => {
	assert.equal(transcriptUrl('/cosmo/api?action=download&id=fil_1&v=3'), '/cosmo/api?action=transcript&id=fil_1');
	for (const src of ['/cosmo/api/key?token=t&file=f&id=x&action=download', '/cosmo/rig/api?op=file&path=a.mp4', '/cosmo/api?action=zip&id=x', '/cosmo/api']) assert.equal(transcriptUrl(src), null, src);
});

test('times', () => assert.deepEqual([0, 65.9, 3723].map(clock), ['0:00', '1:05', '1:02:03']));
