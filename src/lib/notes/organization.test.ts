import test from 'node:test';
import assert from 'node:assert/strict';
import { extractFrontmatterMeta, groupNotes, inferCourseFromPath, isAllowedClassNotePath, neighbours, normalizeNotePath } from './organization.ts';

test('normalizeNotePath & isAllowedClassNotePath block career, backpack, Auto Suite, and traversal', () => {
	assert.equal(normalizeNotePath('classes/quantum/notes/Lecture 1.md'), 'quantum/notes/Lecture 1.md');
	assert.equal(normalizeNotePath('INDEX.md'), 'INDEX.md');
	assert.equal(normalizeNotePath('Auto Suite/Reports/Test.md'), null);
	assert.equal(normalizeNotePath('career/cover letters/Anduril.md'), null);
	assert.equal(normalizeNotePath('backpack/Graduation Plan.md'), null);
	assert.equal(normalizeNotePath('Home.md'), null);
	assert.equal(normalizeNotePath('AGENTS.md'), null);
	assert.equal(normalizeNotePath('../etc/passwd.md'), null);
	assert.equal(normalizeNotePath('.obsidian/app.md'), null);
	assert.equal(normalizeNotePath('quantum/notes/script.sh'), null);
	assert.equal(isAllowedClassNotePath('quantum/notes/L1.md', 'quantum'), true);
	assert.equal(isAllowedClassNotePath('career/Portfolio.md', 'career'), false);
});

test('the course is the first folder', () => {
	assert.equal(inferCourseFromPath('INDEX.md'), 'classes');
	assert.equal(inferCourseFromPath('quantum/notes/L1.md'), 'quantum');
});

test('extractFrontmatterMeta parses inline and block tags, title, and date', () => {
	const md = `---
title: "Lecture 12: Harmonic Oscillator"
date: 2026-10-14
course: EECS 498
tags:
  - quantum
  - #Harmonic-Oscillator
---

# Fallback Heading
Body text`;
	const meta = extractFrontmatterMeta(md, 'lecture_2026_10_14');
	assert.equal(meta.title, 'Lecture 12: Harmonic Oscillator');
	assert.equal(meta.date, '2026-10-14');
	assert.equal(meta.course, 'EECS 498');
	assert.deepEqual(meta.tags, ['quantum', 'harmonic-oscillator']);
});

test('notes are grouped by course and folder, numbers in order, dated ones newest first', () => {
	const note = (path: string) => ({ path, course: path.split('/')[0], title: path, sha256: '', size_bytes: 1, updated_at: 0 });
	const groups = groupNotes(
		['math_217/x.md', 'quantum/recordings/Lecture 10 - B.md', 'quantum/recordings/Lecture 2 - A.md', 'quantum/labs_extra/L.md', 'quantum/Quantum.md', 'quantum/notes/lecture_2026_09_30.md', 'quantum/notes/lecture_2026_10_14.md', 'quantum/notes/Final Review.md'].map(note)
	);
	assert.deepEqual(groups.map((c) => [c.meta.code, c.count]), [['EECS 498', 7], ['MATH_217', 1]]);
	assert.deepEqual(groups[0].groups.map((g) => [g.label, g.notes.map((n) => n.path.split('/').pop())]), [
		['Overview', ['Quantum.md']],
		['My notes', ['Final Review.md', 'lecture_2026_10_14.md', 'lecture_2026_09_30.md']],
		['Lectures', ['Lecture 2 - A.md', 'Lecture 10 - B.md']],
		['Labs extra', ['L.md']]
	]);
	const { prev, next } = neighbours(groups, 'quantum/recordings/Lecture 2 - A.md');
	assert.deepEqual([prev?.path, next?.path], ['quantum/notes/lecture_2026_09_30.md', 'quantum/recordings/Lecture 10 - B.md']);
	assert.equal(neighbours(groups, 'math_217/x.md').next, undefined);
});
