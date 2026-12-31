/** What becomes of things in the Inbox, with the real folder, queue and runner's calls. */
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { CosmoStore, CosmoTree } from '../cosmo/tree.ts';
import { change } from '../cosmo/rows.ts';
import { openSqlite } from '../platform/sqlite.ts';
import { cancelJob, claimJob, completeJob, failJob, reportProgress, storeOutput } from '../runner/queue.ts';
import { keepPages, queueReadings } from '../search/pages.ts';
import { newest, tryAgain, wordsOf } from './list.ts';
import { MANY, askForWords, nameByWords, type Rig } from './recordings.ts';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const OURS = '2026-12-31 14.05 Recording.m4a';

async function setup(t: TestContext) {
	const dir = mkdtempSync(join(tmpdir(), 'inbox-'));
	const site = openSqlite(':memory:', { migrate: ['drive'] });
	const index = openSqlite(':memory:', { migrate: ['index'] });
	t.after(() => (site.close(), index.close(), rmSync(dir, { recursive: true, force: true })));
	const root = join(dir, 'cosmo');
	const bucket = new CosmoStore(join(dir, 'files'), root);
	const tree = new CosmoTree(root, site, bucket, 'me');
	await tree.sync();
	mkdirSync(join(root, 'Inbox'));
	await tree.sync();
	const inbox = (await site.prepare("SELECT id FROM drive_folders WHERE name = 'Inbox'").first<{ id: string }>())!.id;
	const rig: Rig = { db: site, bucket, tree, ownerId: 'me', runnerSecret: 's' };
	let n = 0;
	const x = {
		site, index, bucket, tree, rig, root, inbox,
		/** The way Capture's uploads arrive. */
		async sent(name: string, mime = 'audio/mp4', folder = inbox) {
			const id = `fil_${++n}`;
			await bucket.put(`drive/me/${id}`, `sound ${n}`);
			await site.prepare("INSERT INTO drive_files (id, folder_id, owner_id, name, mime_type, size_bytes, r2_key, source_device, created_at, updated_at) VALUES (?, ?, 'me', ?, ?, ?, ?, 'web', ?, ?)").bind(id, folder, name, mime, `sound ${n}`.length, `drive/me/${id}`, NOW + n, NOW + n).run();
			await tree.sync();
			return id;
		},
		/** Put into the folder from elsewhere. When it was last touched. */
		async found(name: string, text = 'music') {
			writeFileSync(join(root, 'Inbox', name), text);
			await tree.sync();
			return x.touched(name);
		},
		touched: (name: string) => Math.ceil(statSync(join(root, 'Inbox', name)).ctimeMs),
		name: async (id: string) => (await site.prepare('SELECT name FROM drive_files WHERE id = ?').bind(id).first<{ name: string }>())!.name,
		jobs: async () => (await site.prepare("SELECT filename FROM studio_jobs WHERE op = 'transcribe' ORDER BY created_at, filename").all<{ filename: string }>()).results.map((r) => r.filename),
		list: async (now = NOW) => (await newest({ site, index }, 'me', now, true)).files,
		/** The rig's turn. */
		async hears(transcript: string, now = NOW) {
			const { job } = (await claimJob(site, 'rig', ['transcribe'], now))!;
			await storeOutput(site, bucket, job.id, 'rig', new TextEncoder().encode('out').buffer as ArrayBuffer, 3, 'text/plain');
			await completeJob(site, bucket, job.id, 'rig', { name: 'x.txt', mime: 'text/plain' }, { transcript, srt: transcript && `1\n00:00:00,000 --> 00:00:02,000\n${transcript}\n` }, now);
			await nameByWords(site, tree, 'me', now, job.id);
			return job.filename;
		},
		async fails(error: string, now = NOW) {
			const { job } = (await claimJob(site, 'rig', ['transcribe'], now))!;
			await failJob(site, job.id, 'rig', error, '', now);
		}
	};
	return x;
}

test('a recording is written out once, and then named after its words', async (t) => {
	const x = await setup(t);
	const id = await x.sent(OURS);
	await x.sent('notes.txt', 'text/plain');
	await x.sent('elsewhere.m4a', 'audio/mp4', '');
	assert.deepEqual((await x.list()).map((f) => [f.name, f.state]), [['notes.txt', ''], [OURS, 'waiting']]);

	const both = await Promise.all([askForWords(x.rig, NOW), askForWords(x.rig, NOW)]);
	assert.equal(both[0] + both[1], 1, 'an upload and the round each minute, at the same moment');
	assert.equal(await askForWords(x.rig, NOW + 90_000), 0);
	assert.deepEqual(await x.jobs(), [OURS]);

	await x.hears('So, um, okay, ask about the readout noise. Then the rest.');
	assert.equal(await x.name(id), '2026-12-31 Ask about the readout noise.m4a');
	assert.deepEqual(readdirSync(join(x.root, 'Inbox')).sort(), ['2026-12-31 Ask about the readout noise.m4a', 'notes.txt'], 'also on the disk');
	const [, done] = await x.list();
	assert.deepEqual([done.state, done.words, done.more], ['done', 'So, um, okay, ask about the readout noise. Then the rest.', false]);
	assert.equal(await askForWords(x.rig, NOW + 48 * HOUR), 0);

	// The same thought again: both keep a name of their own.
	const twin = await x.sent(OURS);
	await askForWords(x.rig, NOW);
	await x.hears('Ask about the readout noise.');
	assert.equal(await x.name(twin), '2026-12-31 Ask about the readout noise (2).m4a');
});

test('a name Ryan gave stays, and one without telling words keeps what it has', async (t) => {
	const x = await setup(t);
	const given = await x.sent('Office hours.m4a');
	const at = x.touched('Office hours.m4a') + 61_000;
	await askForWords(x.rig, at);
	await x.hears('Ask about the readout noise.', at);
	assert.equal(await x.name(given), 'Office hours.m4a');

	const renamed = await x.sent(OURS);
	await askForWords(x.rig, NOW);
	await x.tree.change(() => change(x.site, 'file', renamed, 'me', { name: 'Mine.m4a' }).run());
	await x.hears('Ask about the readout noise.');
	assert.equal(await x.name(renamed), 'Mine.m4a');

	const silent = await x.sent(OURS);
	await askForWords(x.rig, NOW);
	await x.hears('Thank you.');
	assert.equal(await nameByWords(x.site, x.tree, 'me', NOW), 0);
	assert.equal(await x.name(silent), OURS);

	const nothing = await x.sent('2026-12-31 14.06 Recording.m4a');
	await askForWords(x.rig, NOW);
	await x.hears('');
	assert.equal((await x.list()).find((f) => f.id === nothing)!.state, 'empty');
	assert.equal(await askForWords(x.rig, NOW + 48 * HOUR), 0, 'silence isn’t a failure');
});

test('the words found another way name it too', async (t) => {
	const x = await setup(t);
	const id = await x.sent(OURS);
	await x.site.prepare("INSERT INTO drive_file_text (file_id, owner_id, source, text, cues, updated_at) VALUES (?, 'me', 'transcript', 'Water the plants.', '', 1)").bind(id).run();
	assert.equal(await askForWords(x.rig, NOW), 0);
	assert.equal(await nameByWords(x.site, x.tree, 'me', NOW), 1);
	assert.equal(await x.name(id), '2026-12-31 Water the plants.m4a');
	assert.equal(await nameByWords(x.site, x.tree, 'me', NOW), 0);
});

test('one that failed gets another try the next day, and after that only by hand', async (t) => {
	const x = await setup(t);
	const id = await x.sent(OURS);
	const state = async (now: number) => {
		const [f] = await x.list(now);
		return [f.state, f.error, f.again];
	};
	await askForWords(x.rig, NOW);
	await x.fails('no sound in it');
	assert.deepEqual(await state(NOW), ['failed', 'no sound in it', true]);
	assert.equal(await askForWords(x.rig, NOW + 23 * HOUR), 0);
	assert.equal(await askForWords(x.rig, NOW + 25 * HOUR), 1);
	await x.fails('no sound in it', NOW + 25 * HOUR);
	assert.equal(await askForWords(x.rig, NOW + 100 * HOUR), 0);
	assert.deepEqual(await state(NOW + 100 * HOUR), ['failed', 'no sound in it', false]);

	const taps = await Promise.all([tryAgain(x.rig, id, NOW + 101 * HOUR), tryAgain(x.rig, id, NOW + 101 * HOUR)]);
	assert.deepEqual(taps.sort(), [false, true]);
	assert.equal((await x.jobs()).length, 3);
});

test('one that Ryan cancelled isn’t asked for again', async (t) => {
	const x = await setup(t);
	const id = await x.sent(OURS);
	await askForWords(x.rig, NOW);
	await cancelJob(x.site, (await x.site.prepare('SELECT id FROM studio_jobs').first<{ id: string }>())!.id, NOW);
	assert.equal(await askForWords(x.rig, NOW + 25 * HOUR), 0);
	const [f] = await x.list(NOW + 25 * HOUR);
	assert.deepEqual([f.state, f.error, f.again], ['failed', 'Cancelled', false]);
	assert.equal(await tryAgain(x.rig, id, NOW + 26 * HOUR), true, 'unless Ryan wants it after all');
});

test('a file that’s still being written waits, and one that grew counts as new', async (t) => {
	const x = await setup(t);
	const first = await x.found('lecture.mp4', 'half');
	assert.equal(await askForWords(x.rig, first + 59_000), 0);
	assert.equal(await askForWords(x.rig, first + 61_000), 1);
	await x.hears('Only the first half', first + 61_000);

	appendFileSync(join(x.root, 'Inbox', 'lecture.mp4'), ' and the rest');
	await x.tree.sync({ full: true });
	const second = x.touched('lecture.mp4');
	assert.equal(await askForWords(x.rig, second + 59_000), 0);
	assert.equal(await askForWords(x.rig, second + 61_000), 1);
	const [{ id }] = await x.list();
	assert.deepEqual({ ...(await x.site.prepare('SELECT tries, size_bytes FROM inbox_tries WHERE file_id = ?').bind(id).first()) }, { tries: 1, size_bytes: 17 });
});

test('an album dropped in by mistake is left alone, but not what Capture sent', async (t) => {
	const x = await setup(t);
	let last = 0;
	for (let i = 1; i <= MANY + 1; i++) last = await x.found(`${i} Track.mp3`);
	assert.equal(await askForWords(x.rig, last + 61_000), 0);
	const ours = await x.sent(OURS);
	assert.equal(await askForWords(x.rig, last + 1000), 1, 'ours at once, whatever else is there');
	assert.deepEqual(await x.jobs(), [OURS]);
	const list = await x.list();
	assert.deepEqual([...new Set(list.filter((f) => f.id !== ours).map((f) => f.state))], ['left']);

	assert.equal(await tryAgain(x.rig, list.find((f) => f.state === 'left')!.id, last + 61_000), true, 'asked for by hand');
	assert.equal(await askForWords(x.rig, last + 61_000), MANY, 'the rest are few enough now');

	mkdirSync(join(x.root, 'Inbox', 'Album'));
	writeFileSync(join(x.root, 'Inbox', 'Album', 'Song.mp3'), 'la');
	await x.tree.sync();
	assert.equal(await askForWords(x.rig, last + 9e9), 0, 'folders aren’t looked into');
});

test('a photo is read like any picture in Cosmo, and the list follows it', async (t) => {
	const x = await setup(t);
	const id = await x.sent('2026-12-31 14.05 Photo.jpg', 'image/jpeg');
	const state = async () => {
		const [f] = await x.list();
		return [f.kind, f.state, f.words || f.error];
	};
	const dbs = { site: x.site, index: x.index };
	const queue = (now = NOW) => queueReadings(dbs, x.bucket, x.tree, { ownerId: 'me', runnerSecret: 's' }, now, async () => true);
	assert.deepEqual(await state(), ['picture', 'waiting', '']);
	assert.equal(await queue(), 1);
	assert.deepEqual(await state(), ['picture', 'waiting', '']);
	const claim = async () => (await claimJob(x.site, 'rig', ['read_pages'], NOW))!.job.id;
	const first = await claim();
	await reportProgress(x.site, first, 'rig', 40, 'reading', NOW);
	assert.deepEqual([(await x.list())[0].state, (await x.list())[0].pct], ['working', 40]);
	await failJob(x.site, first, 'rig', 'the model gave up', '', NOW);
	assert.deepEqual(await state(), ['picture', 'failed', 'the model gave up']);
	assert.equal(await tryAgain(x.rig, id, NOW), true);
	assert.deepEqual(await state(), ['picture', 'waiting', '']);

	const again = await claim();
	const pages = new TextEncoder().encode(JSON.stringify([[1, `On the board: ${'Kirchhoff '.repeat(60)}`]]));
	await storeOutput(x.site, x.bucket, again, 'rig', pages.buffer as ArrayBuffer, pages.byteLength, 'application/json');
	await completeJob(x.site, x.bucket, again, 'rig', { name: 'p.json', mime: 'application/json' }, { pages: 1 }, NOW);
	await keepPages(dbs, x.bucket, again);
	const [f] = await x.list();
	assert.deepEqual([f.state, f.more, f.words.length < 300], ['done', true, true]);
	assert.match((await wordsOf(dbs, 'me', id))!, /^On the board: (Kirchhoff ?){60}$/);
	assert.equal(await wordsOf(dbs, 'someone else', id), null);
});

test('without a rig nothing is waited for', async (t) => {
	const x = await setup(t);
	await x.sent(OURS);
	const { files, folder, wait } = await newest({ site: x.site, index: x.index }, 'me', NOW, false);
	assert.deepEqual([files[0].state, folder, wait.why], ['', x.inbox, '']);
});
