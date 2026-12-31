import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moved, readCues, toSrt, toVtt } from './cues.ts';
import { backwards, between, clock, faster, inFile, lengthOf, seconds, whenIs } from './time.ts';

test('a moment is found in both directions, through cuts, speeds and turning around', () => {
	const all = [{ from: 0, to: 100, rate: 1 }];
	const cut = [...between(all, 0, 10), ...between(all, 20, 100)];
	const quick = faster(cut, 2);
	assert.equal(lengthOf(quick), 45);
	assert.deepEqual(inFile(quick, 6), { at: 22, piece: 1 });
	assert.deepEqual(whenIs(quick, 8, 24), [[4, 5], [5, 7]]);
	const back = backwards(quick);
	assert.deepEqual(inFile(back, 39), { at: 22, piece: 0 });
	assert.deepEqual(whenIs(back, 22, 24), [[38, 39]]);
	assert.deepEqual(between(back, 38, 41), [{ from: 24, to: 20, rate: 2 }, { from: 10, to: 8, rate: 2 }]);
});
test('times are read the way people type them', () => {
	assert.deepEqual(['12.5', '1:30', '1:02:03,5', '', 'x', '1:-2', '1:2:3:4'].map(seconds), [12.5, 90, 3723.5, null, null, null, null]);
	assert.deepEqual([clock(5), clock(59.99), clock(3723.46), clock(65, 0)], ['0:05.0', '1:00.0', '1:02:03.5', '1:05']);
});
test('subtitles are read from both kinds, and go along with what’s cut', () => {
	const srt = '1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>One</i>\r\n\r\n2\r\n00:00:12,000 --> 00:00:13,000\r\nTwo\r\nlines\r\n';
	const cues = readCues(srt);
	assert.deepEqual(cues, [{ from: 1, to: 2.5, text: 'One' }, { from: 12, to: 13, text: 'Two\nlines' }]);
	assert.deepEqual(readCues(toVtt(cues)), cues);
	assert.deepEqual(readCues(toSrt(cues)), cues);
	assert.deepEqual(readCues('WEBVTT\n\nNOTE no\n\n01:02.000 --> 01:01.000\nbackwards\n\n'), []);
	assert.deepEqual(moved(cues, [{ from: 10, to: 20, rate: 2 }]).map((c) => [c.from, c.to]), [[1, 1.5]]);
});
