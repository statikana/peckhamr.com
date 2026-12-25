import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { dayInName, queueRecordingBatch } from './batch.ts';
import { claimJob } from '../runner/queue.ts';
import { openSqlite } from '../platform/sqlite.ts';
import { tempStore } from '../platform/testStore.ts';

const NOW = Date.UTC(2026, 11, 25, 6);

test('the day of a recording comes from its name', () => {
	assert.equal(dayInName('2026-11-09 lecture.mp4'), '2026-11-09');
	assert.equal(dayInName('CAPTIONED Druids.mp4'), '');
});

test('every recording in a folder, once, behind everyone else', async (t) => {
	const site = openSqlite(':memory:', { migrate: ['drive'] });
	const index = openSqlite(':memory:', { migrate: ['index'] });
	t.after(() => (site.close(), index.close()));
	const { bucket } = tempStore();
	const root = mkdtempSync(join(tmpdir(), 'batch-'));
	const tree = { abs: (rel: string) => join(root, rel) };
	const file = async (id: string, name: string, mime = 'video/mp4') => {
		writeFileSync(join(root, name), `bytes of ${name}`);
		await site.prepare("INSERT INTO drive_files (id, folder_id, owner_id, name, mime_type, r2_key, created_at, updated_at) VALUES (?, 'fld_l', 'me', ?, ?, ?, 1, 1)").bind(id, name, mime, `cosmo:${name}`).run();
	};
	await file('f1', '2026-09-02 lecture.mp4');
	await file('f2', '2026-09-04 lecture.mp4');
	await file('f3', 'slides.pdf', 'application/pdf');
	await site.prepare("INSERT INTO drive_file_text (file_id, owner_id, source, text, updated_at) VALUES ('f2', 'me', 'transcript', 'hi', 1)").run();
	await index.prepare("INSERT INTO notes (path, course, title, content, sha256, updated_at) VALUES ('eecs280/topics/A.md', 'eecs280', 'A', '', '', 0)").run();
	const batch = (op: 'lecture_notes' | 'transcribe') => queueRecordingBatch({ site, index }, bucket, tree, { ownerId: 'me', folderId: 'fld_l', op, course: 'eecs280', runnerSecret: 's' }, NOW);

	const words = await batch('transcribe');
	assert.deepEqual(words.queued.map((q) => q.name), ['2026-09-02 lecture.mp4']);
	assert.deepEqual(words.skipped, [{ name: '2026-09-04 lecture.mp4', why: 'has a transcript' }]);
	assert.deepEqual((await batch('transcribe')).skipped.map((s) => s.why), ['waiting already', 'has a transcript']);

	const lectures = await batch('lecture_notes');
	assert.equal(lectures.queued.length, 2);
	const row = await site.prepare("SELECT options_json, batch FROM studio_jobs WHERE op = 'lecture_notes' AND json_extract(options_json, '$.cosmo_file') = 'f1'").first<{ options_json: string; batch: number }>();
	assert.equal(JSON.parse(row!.options_json).date, '2026-09-02');
	assert.equal(row!.batch, 1);

	// Studio's own job, queued after the batch, still goes first.
	await site.prepare("INSERT INTO studio_jobs (id, filename, mime_type, options_json, input_r2_key, status, created_at, updated_at, owner_id, op, ticket) VALUES ('mine', 'a.mp3', 'audio/mpeg', '{}', 'k', 'queued', ?, ?, 'me', 'transcribe', '{\"expires_at\": 99999999999999}')").bind(NOW + 1, NOW + 1).run();
	assert.equal((await claimJob(site, 'rig', ['transcribe', 'lecture_notes'], NOW + 2))!.job.id, 'mine');
});
