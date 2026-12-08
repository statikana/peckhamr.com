import test from 'node:test';
import assert from 'node:assert/strict';
import {
	buildOrganizedTree,
	extractFrontmatterMeta,
	getPrevNextNotes,
	inferCourseFromPath,
	isAllowedClassNotePath,
	normalizeNotePath,
	toVaultDisplayPath,
	type NoteSummaryItem
} from './organization.ts';

const SAMPLE_NOTES: NoteSummaryItem[] = [
	{
		path: 'quantum/Quantum.md',
		course: 'quantum',
		title: 'EECS 498 Quantum Photonics',
		sha256: 'a',
		size_bytes: 2000,
		updated_at: 1000,
		tags: ['quantum', 'index']
	},
	{
		path: 'quantum/Crib Sheet.md',
		course: 'quantum',
		title: 'Quantum Crib Sheet',
		sha256: 'b',
		size_bytes: 3000,
		updated_at: 2000,
		tags: ['quantum', 'exam']
	},
	{
		path: 'quantum/notes/Final Review.md',
		course: 'quantum',
		title: 'Final Review',
		sha256: 'c0',
		size_bytes: 2500,
		updated_at: 5500,
		tags: ['quantum', 'review']
	},
	{
		path: 'quantum/recordings/Lecture 10 - Decoy-State.md',
		course: 'quantum',
		title: 'Lecture 10: Decoy-State',
		sha256: 'c',
		size_bytes: 4000,
		updated_at: 5000,
		tags: ['quantum', 'qkd']
	},
	{
		path: 'quantum/recordings/Lecture 2 - EM Waves.md',
		course: 'quantum',
		title: 'Lecture 2: EM Waves',
		sha256: 'd',
		size_bytes: 3500,
		updated_at: 3000,
		tags: ['quantum']
	},
	{
		path: 'quantum/homework/Homework 1.md',
		course: 'quantum',
		title: 'Homework 1',
		sha256: 'e',
		size_bytes: 1500,
		updated_at: 4000,
		tags: ['homework']
	},
	// Non-class items should always be excluded!
	{
		path: 'Auto Suite/Tools/01 - Todoist & Canvas Sync.md',
		course: 'auto-suite',
		title: 'Todoist & Canvas Sync',
		sha256: 'f',
		size_bytes: 1200,
		updated_at: 6000
	},
	{
		path: 'Home.md',
		course: 'auto-suite',
		title: 'Home',
		sha256: 'g',
		size_bytes: 5000,
		updated_at: 7000
	},
	{
		path: 'career/cover letters/Anduril.md',
		course: 'career',
		title: 'Anduril Cover Letter',
		sha256: 'h',
		size_bytes: 900,
		updated_at: 8000,
		tags: ['career']
	},
	{
		path: 'backpack/Graduation Plan.md',
		course: 'backpack',
		title: 'Graduation Plan',
		sha256: 'i',
		size_bytes: 1000,
		updated_at: 9000
	}
];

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

test('toVaultDisplayPath and inferCourseFromPath work for class folders', () => {
	assert.equal(toVaultDisplayPath('quantum/notes/Lecture 1.md'), 'classes/quantum/notes/Lecture 1.md');
	assert.equal(toVaultDisplayPath('INDEX.md'), 'classes/INDEX.md');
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

test('buildOrganizedTree strictly excludes career/backpack/Auto Suite and separates Personal Notes from Lecture Recordings', () => {
	const tree = buildOrganizedTree(SAMPLE_NOTES, { sortMode: 'smart' });
	assert.equal(tree.totalMatched, 6);
	assert.equal(tree.courses.length, 1);

	const quantum = tree.courses[0];
	assert.equal(quantum.meta.code, 'EECS 498');
	assert.deepEqual(
		quantum.subfolders.map((sf) => ({ key: sf.key, label: sf.label })),
		[
			{ key: 'overview', label: 'Overview & Crib Sheets' },
			{ key: 'notes', label: 'Personal Notes' },
			{ key: 'recordings', label: 'Lecture Recordings' },
			{ key: 'homework', label: 'Homework & Exams' }
		]
	);

	assert.equal(quantum.subfolders[0].items[0].note.path, 'quantum/Quantum.md');
	assert.equal(quantum.subfolders[0].items[1].note.path, 'quantum/Crib Sheet.md');
	assert.equal(quantum.subfolders[1].items[0].note.path, 'quantum/notes/Final Review.md');
	assert.equal(quantum.subfolders[1].items[0].kind, 'personal');
	assert.equal(quantum.subfolders[2].items[0].note.path, 'quantum/recordings/Lecture 2 - EM Waves.md');
	assert.equal(quantum.subfolders[2].items[1].note.path, 'quantum/recordings/Lecture 10 - Decoy-State.md');
	assert.equal(quantum.subfolders[2].items[0].kind, 'recording');

	const pn = getPrevNextNotes(tree.flatOrdered, 'quantum/recordings/Lecture 2 - EM Waves.md');
	assert.equal(pn.prev?.note.path, 'quantum/notes/Final Review.md');
	assert.equal(pn.next?.note.path, 'quantum/recordings/Lecture 10 - Decoy-State.md');
});

test('buildOrganizedTree supports personal, recording, homework, tag, and starred filters', () => {
	const onlyPersonal = buildOrganizedTree(SAMPLE_NOTES, { kindFilter: 'personal' });
	assert.equal(onlyPersonal.totalMatched, 1);
	assert.equal(onlyPersonal.flatOrdered[0].note.path, 'quantum/notes/Final Review.md');

	const onlyRecordings = buildOrganizedTree(SAMPLE_NOTES, { kindFilter: 'recording' });
	assert.equal(onlyRecordings.totalMatched, 2);
	assert.equal(onlyRecordings.flatOrdered[0].note.path, 'quantum/recordings/Lecture 2 - EM Waves.md');

	const onlyHw = buildOrganizedTree(SAMPLE_NOTES, { kindFilter: 'homework' });
	assert.equal(onlyHw.totalMatched, 1);
	assert.equal(onlyHw.flatOrdered[0].note.path, 'quantum/homework/Homework 1.md');

	const onlyQkd = buildOrganizedTree(SAMPLE_NOTES, { tagFilter: 'qkd' });
	assert.equal(onlyQkd.totalMatched, 1);
	assert.equal(onlyQkd.flatOrdered[0].note.path, 'quantum/recordings/Lecture 10 - Decoy-State.md');

	const starred = buildOrganizedTree(SAMPLE_NOTES, {
		kindFilter: 'starred',
		starredPaths: new Set(['quantum/Crib Sheet.md'])
	});
	assert.equal(starred.totalMatched, 1);
	assert.equal(starred.flatOrdered[0].note.path, 'quantum/Crib Sheet.md');
});
