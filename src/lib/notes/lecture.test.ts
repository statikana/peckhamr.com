import test from 'node:test';
import assert from 'node:assert/strict';
import { guessLecture } from './lecture.ts';

test('a recording’s course and day, from its name and folders', () => {
	const courses = { quantum: 'EECS 498 Quantum Photonics', stats: 'STATS 412 Probability & Statistics', math_217: 'Math 217' };
	assert.deepEqual(guessLecture('Lectures/EECS 498/2026-11-09 lecture.mp4', courses), { course: 'quantum', date: '2026-11-09' });
	assert.deepEqual(guessLecture('lecture_quantum_2026_11_11.mp4', courses), { course: 'quantum', date: '2026-11-11' });
	assert.deepEqual(guessLecture('Uploads/STATS412 week 3.m4a', courses), { course: 'stats', date: '' });
	assert.deepEqual(guessLecture('math_217/20261301.mp4', courses), { course: 'math_217', date: '' });
	assert.deepEqual(guessLecture('GX010042.MP4', courses), { course: '', date: '' });
});
