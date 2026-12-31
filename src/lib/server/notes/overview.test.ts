import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openSqlite } from '../platform/sqlite.ts';
import { openLine, soon, whenIs } from '../../notes/soon.ts';
import { checkDates, hasDay, courseDates, readNextPlan } from './dates.ts';
import { courseOverview } from './overview.ts';
import { sameLecture } from './recordings.ts';

const NOW = Date.UTC(2026, 9, 10, 16);

test('a day counts only if the file has it', () => {
	const text = '10/12  Study for midterm\n10/14 Midterm Exam\nFinal essay: Dec. 15th, quiz on 3 September, makeup 1/14';
	for (const day of ['2026-10-14', '2026-10-12', '2026-12-15', '2026-09-03', '2027-01-14']) assert.ok(hasDay(text, day), day);
	for (const day of ['2026-10-15', '2026-10-01', '2026-12-05', '2026-09-30', '2026-01-04', '2026-11-14']) assert.ok(!hasDay(text, day), day);
	const row = (date: string, extra = {}) => ({ date, time: '', title: 'Midterm  Exam', kind: 'exam', ...extra });
	assert.deepEqual(checkDates({ dates: [row('2026-12-15', { title: 'Final essay', kind: 'essay', time: '13:30' }), row('2026-10-14'), row('2026-10-14'), row('2026-10-15'), row('2026-13-45'), row('10/14'), row('2026-10-12', { kind: 'party' }), row('2026-10-12', { time: '25:00' }), row('2025-10-12')] }, text, NOW), [
		{ day: '2026-10-12', time: '', title: 'Midterm Exam', kind: 'exam' },
		{ day: '2026-10-14', time: '', title: 'Midterm Exam', kind: 'exam' },
		{ day: '2026-12-15', time: '13:30', title: 'Final essay', kind: 'essay' }
	]);
	assert.deepEqual(checkDates(null, text, NOW), []);
});

test('recordings and notes by name', () => {
	assert.ok(sameLecture('Tristan 1.mp4', 'Tristan & Isolt Part 1'));
	assert.ok(!sameLecture('Tristan 1.mp4', 'Tristan & Isolt Part 2'));
	assert.ok(sameLecture('CAPTIONED Druids - Copy.mp4', 'Druids & Celtic Religion'));
	assert.ok(!sameLecture('Lecture recording.mp4', 'Lecture on druids'));
});

test('what is open in a course', async (t) => {
	const site = openSqlite(':memory:', { migrate: ['drive'] });
	const index = openSqlite(':memory:', { migrate: ['index'] });
	t.after(() => (site.close(), index.close()));
	const put = async (id: string, name: string, folder: string, mime = 'video/mp4', at = 1) => {
		await site.prepare("INSERT INTO drive_files (id, folder_id, owner_id, name, mime_type, r2_key, created_at, updated_at) VALUES (?, ?, 'me', ?, ?, ?, 1, ?)").bind(id, folder, name, mime, `cosmo:${id}`, at).run();
	};
	for (const [id, parent, name] of [['l', '', 'Lectures'], ['q', 'l', 'EECS 498'], ['s', 'l', 'STATS 412']]) await site.prepare("INSERT INTO drive_folders (id, parent_id, owner_id, name, created_at, updated_at) VALUES (?, ?, 'me', ?, 1, 1)").bind(id, parent, name).run();
	const note = (path: string, course: string, title: string, day = '') => index.prepare("INSERT INTO notes (path, course, title, content, sha256, updated_at, doc_date) VALUES (?, ?, ?, '', '', 0, ?)").bind(path, course, title, day).run();
	await note('quantum/recordings/Lecture 17 - Qumodes.md', 'quantum', 'Lecture 17', '2026-11-09');
	await note('stats/notes/lecture_2026_09_30.md', 'stats', 'A page', '2026-09-30');
	await put('r1', '2026-11-09 lecture.mp4', 'q');
	await put('r2', '2026-11-11 lecture.mp4', 'q');
	await put('r3', '2026-11-16 lecture.mp4', 'q');
	await put('r4', '2026-09-30 lecture.mp4', 's');
	await put('r5', 'holiday.mp4', '');
	await site.prepare("INSERT INTO studio_jobs (id, filename, mime_type, options_json, input_r2_key, status, created_at, updated_at, owner_id, op) VALUES ('j', 'a', 'video/mp4', '{\"cosmo_file\":\"r3\"}', 'k', 'queued', 1, 1, 'me', 'lecture_notes')").run();
	await site.prepare("INSERT INTO note_uploads (id, filename, mime_type, r2_key, course_hint, status, summary, created_at) VALUES ('u1', 'p.jpg', 'image/jpeg', 'k', '', 'waiting', '{\"course\":\"stats\"}', 1), ('u2', 'p.jpg', 'image/jpeg', 'k', '', 'error', '', 1)").run();

	// Two versions of a syllabus. The model is asked about each once.
	await put('p1', 'Syllabus_updated_oct26.pdf', 's', 'application/pdf', NOW - 5);
	await put('p2', 'Syllabus_updated_sep30.pdf', 's', 'application/pdf', NOW - 1);
	for (const [id, body] of [['p1', 'Exam 2: Oct 22, 1 pm'], ['p2', 'Exam 2: Oct 20']]) {
		await index.prepare("INSERT INTO passages (source, kind, title, course, place, at, body) VALUES (?, 'pdf', 'S', 'stats', 'p. 1', 1, ?)").bind(`file:${id}`, body).run();
		await index.prepare("INSERT INTO indexed_files (file_id, stamp, passages, error, indexed_at) VALUES (?, 'v1', 1, '', 1)").bind(id).run();
	}
	const asked: string[] = [];
	const model = (async (_: string, init: RequestInit) => {
		const said = (JSON.parse(String(init.body)) as { messages: Array<{ content: string }> }).messages[0].content;
		asked.push(said);
		const day = said.includes('Oct 22') ? '2026-10-22' : '2026-10-20';
		return Response.json({ message: { content: JSON.stringify({ dates: [{ date: day, time: day.endsWith('22') ? '13:00' : '', title: 'Exam 2', kind: 'exam' }, { date: '2026-12-01', time: '', title: 'Made up', kind: 'exam' }] }) } });
	}) as unknown as typeof fetch;
	const off = (async () => new Response('', { status: 503 })) as unknown as typeof fetch;
	assert.equal(await readNextPlan(site, index, {}, NOW, off), '', 'the GPU is busy: later');
	assert.equal(await readNextPlan(site, index, { stats: 'STATS 412 Probability' }, NOW, model), 'Syllabus_updated_sep30.pdf');
	assert.equal(await readNextPlan(site, index, {}, NOW, model), 'Syllabus_updated_oct26.pdf');
	assert.equal(await readNextPlan(site, index, {}, NOW, model), '');
	assert.equal(asked.length, 2);
	assert.match(asked[0], /STATS 412 Probability/);
	assert.deepEqual((await courseDates(site, index)).get('stats')!.map((d) => d.day), ['2026-10-22']);

	// Left in the middle: r1 has notes, r2 not, r4 long ago, r3 taken off, r5 is a song.
	await note('quantum/recordings/Lecture 18.md', 'quantum', 'Squeezing');
	await index.prepare("UPDATE notes SET recording = 'r1' WHERE title = 'Squeezing'").run();
	const DAY = 86_400_000;
	for (const [id, position, length, at, off] of [['r1', 1390, 4700, NOW - DAY, 0], ['r2', 700, 0, NOW - 5, 0], ['r4', 1390, 4700, NOW - 30 * DAY, 0], ['r3', 1390, 4700, NOW - 9, NOW], ['r5', 100, 200, NOW, 0]] as const)
		await site.prepare('INSERT INTO playback VALUES (?, ?, ?, ?, ?)').bind(id, position, length, at, off).run();

	const { courses, photos, goOn, places } = await courseOverview({ site, index }, NOW);
	assert.deepEqual(goOn.map((g) => [g.id, g.name, g.course]), [['r2', '2026-11-11 lecture', 'quantum'], ['r1', 'Squeezing', 'quantum']]);
	assert.deepEqual([places.r4.position, places['quantum/recordings/Lecture 18.md'].position, places['stats/notes/lecture_2026_09_30.md']], [1390, 1390, undefined]);
	assert.deepEqual(courses.quantum, { recordings: 3, without: [{ id: 'r2', name: '2026-11-11 lecture.mp4', waiting: false }, { id: 'r3', name: '2026-11-16 lecture.mp4', waiting: true }], folder: 'q', photos: 0, next: [], over: [], about: 0 });
	assert.deepEqual(courses.stats, { recordings: 1, without: [{ id: 'r4', name: '2026-09-30 lecture.mp4', waiting: false }], folder: 's', photos: 1, next: [{ day: '2026-10-22', time: '13:00', title: 'Exam 2', kind: 'exam', file: 'p1' }], over: [], about: 0 });
	assert.equal(photos, 1);
	assert.equal(openLine(courses.stats, NOW), 'Exam 2 Oct 22 · 1 recording without notes · 1 photo waiting');
	assert.equal(openLine(courses.stats, NOW - 20 * 86_400_000), '1 recording without notes · 1 photo waiting');
	assert.equal(openLine({ recordings: 2, without: [{ id: 'x', name: 'x', waiting: true }], folder: '', photos: 0, next: [], over: [], about: 0 }), '');
	assert.equal(soon('2026-10-11', NOW), 1);
	assert.equal(whenIs(courses.stats.next[0], NOW), 'Thu, Oct 22 at 1:00 PM, in 12 days');

	// A syllabus that's gone takes its dates along.
	await site.prepare("UPDATE drive_files SET trashed_at = 1 WHERE id = 'p1'").run();
	await readNextPlan(site, index, {}, NOW, model);
	assert.equal((await index.prepare('SELECT COUNT(*) AS n FROM course_dates').first<{ n: number }>())!.n, 1);
});
