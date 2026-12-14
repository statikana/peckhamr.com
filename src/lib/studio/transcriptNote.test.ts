import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTranscriptNote, cleanTitle, noteCourses, titleFromFile } from './transcriptNote.ts';
import { classifyNote, extractFrontmatterMeta } from '../notes/organization.ts';

test('titles are safe file names', () => {
	assert.equal(cleanTitle('Lecture 3: Gauss/Law?'), 'Lecture 3 Gauss Law');
	assert.equal(cleanTitle('...hidden'), 'hidden');
	assert.equal(cleanTitle('   '), 'Transcript');
	assert.equal(titleFromFile('lecture_03-gauss.m4a'), 'lecture 03 gauss');
});

test('courses come from the catalog, without the index', () => {
	const keys = noteCourses().map((c) => c.key);
	assert.ok(keys.includes('physics'));
	assert.ok(!keys.includes('classes'));
});

test('note lands in Lecture Recordings with frontmatter /notes reads', () => {
	const note = buildTranscriptNote({
		course: 'physics',
		title: 'Lecture 3: "Gauss"',
		date: '2026-12-13',
		source: 'lecture3.m4a',
		text: '  So today we cover flux.  '
	});
	assert.equal(note.path, 'physics/recordings/2026-12-13 Lecture 3 Gauss.md');
	const fm = extractFrontmatterMeta(note.content, 'x');
	assert.equal(fm.title, 'Lecture 3 Gauss');
	assert.equal(fm.date, '2026-12-13');
	assert.deepEqual(fm.tags, ['transcript']);
	assert.ok(note.content.endsWith('So today we cover flux.\n'));
	const c = classifyNote({ path: note.path, course: 'physics', title: fm.title, sha256: '', size_bytes: 1, updated_at: 1, doc_date: fm.date, tags: fm.tags });
	assert.equal(c.subfolderLabel, 'Lecture Recordings');
});

test('bad course or date falls back safely', () => {
	const note = buildTranscriptNote({ course: '../etc', title: 't', date: 'nope', source: '', text: 'x' });
	assert.ok(note.path.startsWith('etc/recordings/'));
	assert.match(note.path, /\/\d{4}-\d{2}-\d{2} t\.md$/);
	assert.ok(!note.content.includes('source:'));
});
