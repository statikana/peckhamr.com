import test from 'node:test';
import assert from 'node:assert/strict';
import {
	buildOrganizedTree,
	classifyNote,
	extractFrontmatterMeta,
	getPrevNextNotes,
	inferCourseFromPath,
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
		path: 'quantum/notes/Lecture 10 - Decoy-State.md',
		course: 'quantum',
		title: 'Lecture 10: Decoy-State',
		sha256: 'c',
		size_bytes: 4000,
		updated_at: 5000,
		tags: ['quantum', 'qkd']
	},
	{
		path: 'quantum/notes/Lecture 2 - EM Waves.md',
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
	}
];

test('normalizeNotePath blocks traversal, dotfiles, and non-markdown', () => {
	assert.equal(normalizeNotePath('classes/quantum/notes/Lecture 1.md'), 'quantum/notes/Lecture 1.md');
	assert.equal(normalizeNotePath('/Auto Suite/Reports/Test.md'), 'Auto Suite/Reports/Test.md');
	assert.equal(normalizeNotePath('../etc/passwd.md'), null);
	assert.equal(normalizeNotePath('.obsidian/app.md'), null);
	assert.equal(normalizeNotePath('quantum/notes/script.sh'), null);
	assert.equal(normalizeNotePath(''), null);
});

test('toVaultDisplayPath only prefixes classes/ for class folders', () => {
	assert.equal(toVaultDisplayPath('Home.md'), 'Home.md');
	assert.equal(toVaultDisplayPath('Auto Suite/Auto Hub.md'), 'Auto Suite/Auto Hub.md');
	assert.equal(toVaultDisplayPath('career/Portfolio.md'), 'career/Portfolio.md');
	assert.equal(toVaultDisplayPath('backpack/Graduation Plan.md'), 'backpack/Graduation Plan.md');
	assert.equal(toVaultDisplayPath('quantum/notes/Lecture 1.md'), 'classes/quantum/notes/Lecture 1.md');
});

test('inferCourseFromPath maps root docs and class slugs', () => {
	assert.equal(inferCourseFromPath('Home.md'), 'auto-suite');
	assert.equal(inferCourseFromPath('Auto Suite/Reports/X.md'), 'auto-suite');
	assert.equal(inferCourseFromPath('career/cover letters/Anduril.md'), 'career');
	assert.equal(inferCourseFromPath('backpack/Graduation Plan.md'), 'backpack');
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

	const inlineMd = `---\ntags: [physics, "E&M", exam]\n---\n# Gauss Law\n`;
	const meta2 = extractFrontmatterMeta(inlineMd, 'gauss');
	assert.equal(meta2.title, 'Gauss Law');
	assert.deepEqual(meta2.tags, ['physics', 'e&m', 'exam']);
});

test('buildOrganizedTree groups into domains, courses, and natural-sorted subfolders', () => {
	const tree = buildOrganizedTree(SAMPLE_NOTES, { sortMode: 'smart' });
	assert.equal(tree.totalMatched, SAMPLE_NOTES.length);
	assert.deepEqual(
		tree.domains.map((d) => d.domain),
		['classes', 'tools', 'personal']
	);

	const quantum = tree.domains[0].courses[0];
	assert.equal(quantum.meta.code, 'EECS 498');
	assert.deepEqual(
		quantum.subfolders.map((sf) => sf.key),
		['overview', 'notes', 'homework']
	);

	// Overview has Quantum.md index before Crib Sheet.md
	assert.equal(quantum.subfolders[0].items[0].note.path, 'quantum/Quantum.md');
	assert.equal(quantum.subfolders[0].items[1].note.path, 'quantum/Crib Sheet.md');

	// Lecture 2 comes before Lecture 10 in natural smart sort!
	assert.equal(quantum.subfolders[1].items[0].note.path, 'quantum/notes/Lecture 2 - EM Waves.md');
	assert.equal(quantum.subfolders[1].items[1].note.path, 'quantum/notes/Lecture 10 - Decoy-State.md');

	// Prev/next stays within course boundary
	const pn = getPrevNextNotes(tree.flatOrdered, 'quantum/notes/Lecture 2 - EM Waves.md');
	assert.equal(pn.prev?.note.path, 'quantum/Crib Sheet.md');
	assert.equal(pn.next?.note.path, 'quantum/notes/Lecture 10 - Decoy-State.md');
});

test('buildOrganizedTree supports kind, tag, and starred filters', () => {
	const onlyHw = buildOrganizedTree(SAMPLE_NOTES, { kindFilter: 'homework' });
	assert.equal(onlyHw.totalMatched, 1);
	assert.equal(onlyHw.flatOrdered[0].note.path, 'quantum/homework/Homework 1.md');

	const onlyQkd = buildOrganizedTree(SAMPLE_NOTES, { tagFilter: 'qkd' });
	assert.equal(onlyQkd.totalMatched, 1);
	assert.equal(onlyQkd.flatOrdered[0].note.path, 'quantum/notes/Lecture 10 - Decoy-State.md');

	const starred = buildOrganizedTree(SAMPLE_NOTES, {
		kindFilter: 'starred',
		starredPaths: new Set(['Home.md'])
	});
	assert.equal(starred.totalMatched, 1);
	assert.equal(starred.flatOrdered[0].note.path, 'Home.md');
	assert.equal(classifyNote(SAMPLE_NOTES[7]).subfolderLabel, 'Cover Letters');
});
