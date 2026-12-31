import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cuesOf } from '../runner/jobs.ts';
import { cut, fileKind, officeText, scrub, stretches, tidy } from './extract.ts';
import { clock } from '../../cosmo/transcript.ts';
import { syncDocuments } from './documents.ts';
import { readZip } from './zip.ts';
import { zipStream } from '../platform/zipStream.ts';
import { openSqlite } from '../platform/sqlite.ts';

async function zipOf(files: Record<string, string>): Promise<Buffer> {
	const parts: Buffer[] = [];
	for await (const b of zipStream(Object.entries(files).map(([name, text]) => ({ name, mtime: 0, data: Buffer.from(text) })))) parts.push(b);
	return Buffer.concat(parts);
}

const slide = (text: string) => `<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;

test('pieces of about the right size, cut between sentences, overlapping a little', () => {
	const text = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} says something about photons.`).join(' ');
	const parts = cut(text, 400, 60);
	assert.ok(parts.length > 5);
	assert.ok(parts.every((p) => p.length <= 400));
	assert.ok(parts.slice(0, -1).every((p) => /\.$/.test(p)), 'each piece ends a sentence');
	assert.deepEqual(cut('short'), ['short']);
	assert.deepEqual(cut('  \n '), []);
});

test('equations hidden in a PDF as base64 are left out', () => {
	assert.equal(scrub('H = <latexit sha1_base64="ab">AAAB8HicbVBNS8NAEJ3</latexit> |0>').replace(/ +/g, ' '), 'H = |0>');
	assert.equal(scrub(`before ${'A1b2'.repeat(30)} after`).replace(/ +/g, ' '), 'before after');
	assert.equal(scrub('nothing hidden here'), 'nothing hidden here');
});

test('slides: words and equations, not animation names or fallback copies', () => {
	const xml = '<a:p><a:r><a:t>Residual</a:t></a:r></a:p><mc:AlternateContent><mc:Choice><m:t>𝜒</m:t></mc:Choice><mc:Fallback><a:t>[eq]</a:t></mc:Fallback></mc:AlternateContent><p:attrName>style.visibility</p:attrName><a:tableStyleId>{00A15C55}</a:tableStyleId>';
	assert.equal(tidy(officeText(xml)), 'Residual\nχ');
});

test('captions as seconds and text', () => {
	assert.deepEqual(cuesOf('1\n00:00:01,500 --> 00:00:04,000\nHello there\n\n2\n01:02:03,000 --> 01:02:05,000\nlast\nwords'), [[1, 'Hello there'], [3723, 'last words']]);
});

test('what kind of document a file is', () => {
	assert.equal(fileKind('Lec 12.pptx', ''), 'slides');
	assert.equal(fileKind('notes.MD', ''), 'text');
	assert.equal(fileKind('scan.jpg', 'image/jpeg'), 'image');
	assert.equal(fileKind('2026-11-09 lecture.mp4', 'video/mp4'), 'recording');
	assert.equal(fileKind('old.ppt', 'application/vnd.ms-powerpoint'), null);
});

test('a transcript with times, in stretches that keep their minute', () => {
	const cues: Array<[number, string]> = [[0, 'Welcome.'], [50, 'Today, squeezing.'], [130, 'First, the vacuum.'], [3725, 'Last words.']];
	assert.deepEqual(stretches(cues).map((s) => [s.place, s.at, s.text]), [['0:00', 0, 'Welcome. Today, squeezing.'], ['2:10', 130, 'First, the vacuum.'], ['1:02:05', 3725, 'Last words.']]);
	assert.equal(clock(65), '1:05');
});

test('the zip reader reads what the zip writer wrote', async () => {
	const zip = readZip(await zipOf({ 'a.txt': 'hello', 'dir/b.xml': '<x/>' }));
	assert.equal(zip.get('a.txt')!().toString(), 'hello');
	assert.equal(zip.get('dir/b.xml')!().toString(), '<x/>');
	assert.throws(() => readZip(Buffer.from('not a zip at all, sorry')), /not a zip/);
});

test('Cosmo\'s documents come into the index, change with the file, and leave with it', async (t) => {
	const root = mkdtempSync(join(tmpdir(), 'docs-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const site = openSqlite(':memory:', { migrate: ['drive'] });
	const index = openSqlite(':memory:', { migrate: ['index'] });
	const tree = { abs: (rel: string) => join(root, rel) };
	writeFileSync(join(root, 'Lec 3.pptx'), await zipOf({ 'ppt/slides/slide1.xml': slide('Beam splitters'), 'ppt/slides/slide2.xml': slide('Hong &amp; Ou &amp; Mandel'), 'ppt/notesSlides/notesSlide2.xml': slide('Two photons bunch.') }));
	writeFileSync(join(root, 'plan.md'), '# Week 1\nIntro to quantum optics.\n# Week 2\nCoherent states.');
	await site.prepare("INSERT INTO drive_folders (id, owner_id, parent_id, name, created_at, updated_at) VALUES ('fl', 'me', '', 'Lectures', 1, 1), ('fq', 'me', 'fl', 'EECS 498', 1, 1)").run();
	const file = (id: string, name: string, mime: string, updated = 1) =>
		site.prepare('INSERT OR REPLACE INTO drive_files (id, folder_id, owner_id, name, mime_type, size_bytes, r2_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 10, ?, 1, ?)').bind(id, 'fq', 'me', name, mime, `cosmo:${name}`, updated).run();
	await file('f1', 'Lec 3.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
	await file('f2', 'plan.md', 'text/markdown');
	await file('f3', '2026-11-09 lecture.mp4', 'video/mp4');
	const courses = { quantum: 'EECS 498 Quantum Photonics' };

	const first = await syncDocuments(site, index, tree, courses);
	assert.deepEqual(first, { indexed: 2, removed: 0, failed: 0, left: 0 }, 'the recording waits for its transcript');
	const rows = (await index.prepare("SELECT source, kind, place, at, course, body FROM passages WHERE source LIKE 'file:%' ORDER BY source, at, place").all<Record<string, unknown>>()).results;
	assert.deepEqual(rows.map((r) => [r.source, r.kind, r.place, r.course]), [
		['file:f1', 'slides', 'slide 1', 'quantum'],
		['file:f1', 'slides', 'slide 2', 'quantum'],
		['file:f2', 'text', 'Week 1', 'quantum'],
		['file:f2', 'text', 'Week 2', 'quantum']
	]);
	assert.match(String(rows[1].body), /Hong & Ou & Mandel\n\nSpeaker notes: Two photons bunch\./);
	const words = await index.prepare("SELECT COUNT(*) AS n FROM passage_words WHERE passage_words MATCH 'bunch'").first<{ n: number }>();
	assert.equal(words?.n, 1, 'searchable by word');

	assert.deepEqual(await syncDocuments(site, index, tree, courses), { indexed: 0, removed: 0, failed: 0, left: 0 }, 'nothing changed');

	await site.prepare("INSERT INTO drive_file_text (file_id, owner_id, source, text, updated_at) VALUES ('f3', 'me', 'transcript', 'Today we squeeze light.', 5)").run();
	writeFileSync(join(root, 'plan.md'), '# Week 1\nIntro, rewritten.');
	await file('f2', 'plan.md', 'text/markdown', 2);
	await site.prepare("UPDATE drive_files SET trashed_at = 9 WHERE id = 'f1'").run();
	assert.deepEqual(await syncDocuments(site, index, tree, courses), { indexed: 2, removed: 1, failed: 0, left: 0 });
	const after = (await index.prepare("SELECT source, kind, body FROM passages WHERE source LIKE 'file:%' ORDER BY source").all<Record<string, string>>()).results;
	assert.deepEqual(after.map((r) => [r.source, r.kind, r.body]), [
		['file:f2', 'text', 'Intro, rewritten.'],
		['file:f3', 'transcript', 'Today we squeeze light.']
	]);
	assert.equal((await index.prepare('SELECT COUNT(*) AS n FROM passage_words').first<{ n: number }>())?.n, 2, 'words left with their passages');

	writeFileSync(join(root, 'broken.pdf'), 'not a pdf');
	await file('f4', 'broken.pdf', 'application/pdf', 3);
	assert.equal((await syncDocuments(site, index, tree, courses)).failed, 1);
	assert.match((await index.prepare("SELECT error FROM indexed_files WHERE file_id = 'f4'").first<{ error: string }>())!.error, /./);
	assert.equal((await syncDocuments(site, index, tree, courses)).failed, 0, 'not tried again until it changes');
});
