import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openSqlite } from '../platform/sqlite.ts';
import { tempStore } from '../platform/testStore.ts';
import { lecturesArrived, readLecturesSeen, saveLecturesSeen, signInWanted } from './arrivals.ts';

const NOW = Date.UTC(2027, 1, 10, 6);
const DAY = 86_400_000;

test('new recordings get what they need', async (t) => {
	const site = openSqlite(':memory:', { migrate: ['drive'] });
	const index = openSqlite(':memory:', { migrate: ['index'] });
	t.after(() => (site.close(), index.close()));
	const root = mkdtempSync(join(tmpdir(), 'arrive-'));
	let synced = 0;
	const tree = { abs: (rel: string) => join(root, rel), sync: async () => void synced++ };
	for (const [id, parent, name] of [['l', '', 'Lectures'], ['a', 'l', 'EECS 370'], ['b', 'l', 'MATH 217'], ['c', 'l', 'EECS 498'], ['d', '', 'EECS 370']]) await site.prepare("INSERT INTO drive_folders (id, parent_id, owner_id, name, created_at, updated_at) VALUES (?, ?, 'me', ?, 1, 1)").bind(id, parent, name).run();
	const put = async (id: string, folder: string, name: string) => {
		writeFileSync(join(root, id), id);
		await site.prepare("INSERT INTO drive_files (id, folder_id, owner_id, name, mime_type, r2_key, created_at, updated_at) VALUES (?, ?, 'me', ?, 'video/mp4', ?, 1, 1)").bind(id, folder, name, `cosmo:${id}`).run();
	};
	await put('fil_1', 'a', '2027-02-08 lecture.mp4');
	await put('fil_2', 'a', '2027-02-09 lecture.mp4');
	await put('fil_3', 'a', 'x7Yz lecture.mp4');
	await put('fil_4', 'b', '2027-02-08 lecture.mp4');
	await put('fil_5', 'c', '2027-02-08 lecture.mp4');
	await put('fil_6', 'd', '2027-02-08 lecture.mp4');
	const note = (path: string, course: string, day: string, recording = '') => index.prepare("INSERT INTO notes (path, course, title, content, sha256, updated_at, doc_date, recording) VALUES (?, ?, 'T', '', '', 0, ?, ?)").bind(path, course, day, recording).run();
	await note('eecs370/recordings/Lecture 01 - A.md', 'eecs370', '2027-02-08');
	// A recording without a day: only the note itself knows.
	await note('eecs370/recordings/Lecture 02 - B.md', 'eecs370', '2027-02-01', 'fil_3');

	const arrived = () => lecturesArrived({ site, index }, tempStore().bucket, tree, { ownerId: 'me', folders: ['EECS 370', 'MATH 217'], runnerSecret: 's' }, NOW);
	assert.deepEqual(await arrived(), { 'EECS 370': 1, 'MATH 217': 1 });
	assert.equal(synced, 1);
	const jobs = (await site.prepare("SELECT op, json_extract(options_json, '$.cosmo_file') AS file, batch FROM studio_jobs ORDER BY file").all<{ op: string; file: string; batch: number }>()).results.map((j) => ({ ...j }));
	assert.deepEqual(jobs, [{ op: 'lecture_notes', file: 'fil_2', batch: 1 }, { op: 'transcribe', file: 'fil_4', batch: 1 }], 'no such course in the vault: a transcript');
	assert.deepEqual(await arrived(), { 'EECS 370': 0, 'MATH 217': 0 }, 'said twice, done once');
});

test('a sign-in is only asked for in a running term, and not at once', async (t) => {
	const db = openSqlite(':memory:', { migrate: ['drive'] });
	t.after(() => db.close());
	assert.equal(signInWanted(await readLecturesSeen(db), NOW), '');
	await saveLecturesSeen(db, { until: NOW + 60 * DAY }, NOW);
	const later = (days: number, said: object) => saveLecturesSeen(db, said, NOW + days * DAY);
	assert.equal(signInWanted(await later(2, { needs: 'umich.instructure.com' }), NOW + 2 * DAY), '');
	assert.equal(signInWanted(await later(4, { needs: 'umich.instructure.com' }), NOW + 4 * DAY), 'umich.instructure.com');
	assert.equal(signInWanted(await readLecturesSeen(db), NOW + 6 * DAY), '', 'the laptop is off: nothing to say about it');
	assert.equal(signInWanted(await later(70, { needs: 'umich.instructure.com' }), NOW + 70 * DAY), '', 'the term is over');
	assert.equal(signInWanted(await later(5, { needs: '' }), NOW + 5 * DAY), '');
});
