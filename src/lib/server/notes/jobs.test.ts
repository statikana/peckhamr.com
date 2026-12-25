import test from 'node:test';
import assert from 'node:assert/strict';
import { addPhoto, deleteUpload, fileUpload, lectureNews, listUploads, noteCourses, noteJobDone, pageDay, queueLecture, type ReadPage } from './jobs.ts';
import type { Place } from './vault.ts';
import { claimJob, completeJob, failJob, storeOutput } from '../runner/queue.ts';
import { openSqlite } from '../platform/sqlite.ts';
import { tempStore } from '../platform/testStore.ts';

const NOW = Date.UTC(2026, 11, 24, 17);
const SCAN = new Uint8Array([0xff, 0xd8, 0xff, 1]).buffer;
const page = (more: Partial<ReadPage> = {}): ReadPage => ({ kind: 'notes', course: 'quantum', sure: 'high', title: 'Homodyne', date: '', taken: '2026-12-20', text: '$x$', ...more });

function setup(t: { after(fn: () => void): void }) {
	const dbs = { site: openSqlite(':memory:', { migrate: ['drive'] }), index: openSqlite(':memory:', { migrate: ['index'] }) };
	const { bucket } = tempStore();
	t.after(() => (dbs.site.close(), dbs.index.close()));
	const sent: Array<Record<string, string>> = [];
	let broken = '';
	const place: Place = async (req) => {
		if (broken) throw new Error(broken);
		sent.push(req);
		return { path: `classes/${req.course}/notes/x.md` };
	};
	const photo = async (more: Partial<Parameters<typeof addPhoto>[2]> = {}) => {
		const id = await addPhoto(dbs, bucket, { ownerId: 'me', name: 'IMG_1.heic', mime: 'image/heic', bytes: new ArrayBuffer(9), course: '', hint: '', runnerSecret: 's', ...more }, NOW);
		return { id, job: (await claimJob(dbs.site, 'rig', ['note_photo'], NOW))! };
	};
	const read = async (jobId: string, note: ReadPage) => {
		await storeOutput(dbs.site, bucket, jobId, 'rig', SCAN, 4, 'image/jpeg');
		await completeJob(dbs.site, bucket, jobId, 'rig', { name: 'IMG_1.jpg', mime: 'image/jpeg' }, { note }, NOW);
		await noteJobDone(dbs, bucket, jobId, NOW, place);
	};
	return { dbs, bucket, sent, place, photo, read, fail: (why: string) => (broken = why) };
}
const addNote = (db: Database, path: string) => db.prepare("INSERT INTO notes (path, course, title, content, sha256, updated_at) VALUES (?, ?, 'T', '', '', 0)").bind(path, path.split('/')[0]).run();

test('a photo is read and filed by itself', async (t) => {
	const { dbs, sent, photo, read } = setup(t);
	await addNote(dbs.index, 'quantum/topics/Homodyne & Heterodyne Detection.md');
	await addNote(dbs.index, 'quantum/recordings/Lecture 22 - Shot Noise.md');
	const { id, job } = await photo({ hint: 'from class' });
	const options = JSON.parse(String(job.ticket.options.studio));
	assert.equal(options.courses.quantum, 'EECS 498 Quantum Photonics');
	assert.equal(options.topics.quantum, 'Shot Noise; Homodyne & Heterodyne Detection');
	assert.equal(options.hint, 'from class');
	assert.equal(job.ticket.limits.gpu, false);
	assert.equal((await listUploads(dbs.site))[0].status, 'queued');
	await read(job.job.id, page());
	assert.deepEqual(sent, [{ kind: 'photo', course: 'quantum', date: '2026-12-20', title: 'Homodyne', text: '$x$', name: 'IMG_1.heic' }]);
	const [u] = await listUploads(dbs.site);
	assert.deepEqual([u.id, u.status, u.path], [id, 'filed', 'classes/quantum/notes/x.md']);
});

test('what is unclear waits for someone, personal photos go nowhere', async (t) => {
	const { dbs, bucket, sent, place, photo, read } = setup(t);
	for (const p of [page({ sure: 'low' }), page({ course: '' }), page({ taken: '' }), page({ kind: 'personal', course: '' })]) await read((await photo()).job.job.id, p);
	assert.equal(sent.length, 0);
	const list = await listUploads(dbs.site);
	assert.deepEqual(list.map((u) => u.status).sort(), ['personal', 'waiting', 'waiting', 'waiting']);
	const undated = list.find((u) => u.page?.course && !u.page.date)!;
	await assert.rejects(fileUpload(dbs.site, bucket, undated.id, {}, NOW, place), /which day/);
	const unclear = list.find((u) => u.status === 'waiting' && !u.page!.course)!;
	await assert.rejects(fileUpload(dbs.site, bucket, unclear.id, { course: 'stats', date: 'tomorrow' }, NOW, place), /date/);
	await fileUpload(dbs.site, bucket, unclear.id, { course: 'stats', date: '2026-12-01' }, NOW, place);
	assert.deepEqual([sent[0].course, sent[0].date], ['stats', '2026-12-01']);
	await fileUpload(dbs.site, bucket, unclear.id, { course: 'stats' }, NOW, place);
	assert.equal(sent.length, 1, 'filed once');
	await deleteUpload(dbs.site, bucket, unclear.id);
	assert.equal(await bucket.head(`note-uploads/${unclear.id}/scan`), null);
});

test('nothing is lost when the vault or the reading fails', async (t) => {
	const { dbs, bucket, place, photo, read, fail } = setup(t);
	fail('The vault isn’t answering');
	const a = await photo();
	await read(a.job.job.id, page());
	let u = (await listUploads(dbs.site))[0];
	assert.deepEqual([u.status, u.error, u.page!.text], ['waiting', 'The vault isn’t answering', '$x$']);
	fail('');
	await fileUpload(dbs.site, bucket, a.id, {}, NOW, place);

	const b = await photo();
	await failJob(dbs.site, b.job.job.id, 'rig', 'Too dark', '', NOW);
	await noteJobDone(dbs, bucket, b.job.job.id, NOW, place);
	u = (await listUploads(dbs.site)).find((x) => x.id === b.id)!;
	assert.deepEqual([u.status, u.error], ['error', 'Too dark']);
	await assert.rejects(photo({ name: 'x.pdf', mime: 'application/pdf' }), /photo/);
});

test('a lecture becomes a note in its course', async (t) => {
	const { dbs, bucket, sent, place, fail } = setup(t);
	await addNote(dbs.index, 'quantum/topics/A.md');
	const ask = (course: string, date = '2026-11-09') => queueLecture(dbs, bucket, { ownerId: 'me', name: 'l.mp4', mime: 'video/mp4', from: new ArrayBuffer(3), course, date, runnerSecret: 's' }, NOW);
	await assert.rejects(ask('career'), /courses/);
	await assert.rejects(ask('quantum', '9 nov'), /date/);
	for (const why of ['', 'There’s a note already']) {
		fail(why);
		const id = await ask('quantum');
		const job = (await claimJob(dbs.site, 'rig', ['lecture_notes'], NOW))!;
		assert.equal(job.ticket.limits.gpu, true);
		await storeOutput(dbs.site, bucket, id, 'rig', new ArrayBuffer(8), 8, 'application/zip');
		await completeJob(dbs.site, bucket, id, 'rig', { name: 'l.zip', mime: 'application/zip' }, { note: { title: 'Noise' } }, NOW);
		await noteJobDone(dbs, bucket, id, NOW, place);
		const row = (await dbs.site.prepare('SELECT summary_json, save_error FROM studio_jobs WHERE id = ?').bind(id).first<{ summary_json: string; save_error: string }>())!;
		if (why) assert.match(row.save_error, /ready but couldn’t be filed: There’s a note/);
		else assert.equal(JSON.parse(row.summary_json).note_path, 'classes/quantum/notes/x.md');
	}
	assert.deepEqual(sent, [{ kind: 'lecture', course: 'quantum', date: '2026-11-09', title: 'Noise', recording: '' }]);
});

test('a batch of lectures says so once, at its end', async (t) => {
	const { dbs, bucket } = setup(t);
	await addNote(dbs.index, 'quantum/topics/A.md');
	const queue = (name: string, batch: boolean, at: number) => queueLecture(dbs, bucket, { ownerId: 'me', name, mime: 'video/mp4', from: new ArrayBuffer(3), course: 'quantum', date: '2026-11-09', runnerSecret: 's', batch }, at);
	const end = async (id: string, at: number, summary: object, status = 'converted') => {
		await dbs.site.prepare('UPDATE studio_jobs SET status = ?, summary_json = ?, updated_at = ? WHERE id = ?').bind(status, JSON.stringify(summary), at, id).run();
		return lectureNews(dbs.site, (await dbs.site.prepare('SELECT id, batch, created_at FROM studio_jobs WHERE id = ?').bind(id).first<{ id: string; batch: number; created_at: number }>())!, at);
	};
	const [a, b, c] = [await queue('a.mp4', true, NOW), await queue('b.mp4', true, NOW), await queue('c.mp4', true, NOW)];
	const alone = await queue('alone.mp4', false, NOW + 1);
	assert.equal(await end(a, NOW + 10, { note: { title: 'Noise' }, note_path: 'classes/quantum/recordings/Lecture 1.md' }), null);
	assert.deepEqual(await end(alone, NOW + 11, { note: { title: 'Light' }, note_path: 'classes/quantum/recordings/Lecture 9.md' }), { title: 'Lecture notes are ready', body: 'Light', url: '/cosmo#notes=quantum%2Frecordings%2FLecture%209.md', tag: alone });
	assert.equal(await end(b, NOW + 12, { error: 'No sound in it' }, 'error'), null);
	assert.deepEqual(await end(c, NOW + 13, { note: { title: 'Loss' }, note_path: 'classes/quantum/recordings/Lecture 2.md' }), { title: 'Notes of 2 lectures are ready', body: 'Noise, Loss. 1 didn’t work', url: '/cosmo#notes', tag: 'lectures' });

	const d = await queue('d.mp4', true, NOW + 20);
	assert.equal((await end(d, NOW + 21, { note: { title: 'Gain' }, note_path: 'classes/quantum/recordings/Lecture 3.md' }))!.body, 'Gain', 'only what is new');
	const e = await queue('e.mp4', true, NOW + 30);
	assert.equal(await end(e, NOW + 31, { error: 'Cancelled' }, 'error'), null);
	const f = await queue('f.mp4', false, NOW + 40);
	assert.equal(await end(f, NOW + 41, { error: 'No sound in it' }, 'error'), null);
});

test('a lecture made from a recording in Cosmo leaves its transcript as the file\'s search text', async (t) => {
	const { dbs, bucket, place } = setup(t);
	await addNote(dbs.index, 'quantum/topics/A.md');
	await dbs.site.prepare("INSERT INTO drive_files (id, owner_id, name, mime_type, r2_key, created_at, updated_at) VALUES ('fil_rec', 'me', 'l.mp4', 'video/mp4', 'cosmo:Lectures/l.mp4', 1, 1)").run();
	const id = await queueLecture(dbs, bucket, { ownerId: 'me', name: 'l.mp4', mime: 'video/mp4', from: new ArrayBuffer(3), course: 'quantum', date: '2026-11-09', runnerSecret: 's', cosmoFileId: 'fil_rec' }, NOW);
	await claimJob(dbs.site, 'rig', ['lecture_notes'], NOW);
	await storeOutput(dbs.site, bucket, id, 'rig', new ArrayBuffer(8), 8, 'application/zip');
	await completeJob(dbs.site, bucket, id, 'rig', { name: 'l.zip', mime: 'application/zip' }, { note: { title: 'Noise' }, transcript: 'today we squeeze light' }, NOW);
	await noteJobDone(dbs, bucket, id, NOW, place);
	const text = await dbs.site.prepare("SELECT source, text FROM drive_file_text WHERE file_id = 'fil_rec'").first<{ source: string; text: string }>();
	assert.deepEqual({ ...text }, { source: 'transcript', text: 'today we squeeze light' });
});

test('the day of a page: written if believable, else the camera, else nobody knows', () => {
	const day = (date: string, taken: string) => pageDay({ date, taken }, NOW);
	assert.equal(day('2026-12-18', '2026-12-20'), '2026-12-18');
	assert.equal(day('2021-12-18', '2026-12-20'), '2026-12-20');
	assert.equal(day('2026-12-30', '2026-12-20'), '2026-12-20');
	assert.equal(day('2026-11-05', ''), '2026-11-05');
	assert.equal(day('2021-11-05', ''), '');
	assert.equal(day('', ''), '');
	assert.equal(day('nonsense', '2030-01-01'), '');
});

test('courses come from the vault', async (t) => {
	const { dbs } = setup(t);
	await addNote(dbs.index, 'math_217/a.md');
	assert.deepEqual((await noteCourses(dbs.index)).courses, { math_217: 'Math 217' });
});
