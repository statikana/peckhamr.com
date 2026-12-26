import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openSqlite } from '../platform/sqlite.ts';
import { write } from '../platform/activity.ts';
import { findProblems } from './alerts.ts';
import { record } from './history.ts';
import { readLaptopCopy, saveLaptopCopy } from './laptopCopy.ts';
import { lastSending, readWeek, sendWeekly, weekMessage } from './weekly.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A Wednesday, late morning in every time zone that matters. */
const NOW = Date.UTC(2026, 11, 30, 16);

async function week() {
	const db = openSqlite(':memory:', { migrate: ['auth', 'drive'] });
	const used = (d: number) => [{ mount: '/', size: 1, used: 100e9, avail: 1 }, { mount: '/var/lib/peckhamr/files', size: 1, used: (5 + d) * 1024 ** 3, avail: 1 }];
	for (let h = 0; h < 7 * 24; h++) for (let m = 0; m < 60; m += 20) await record(db, { updated_at: 0, gpu: { name: '', util: 0, mem_used_mb: 0, mem_total_mb: 1, temp_c: 0, power_w: 50 }, cpu_w: 41, disks: used(Math.floor(h / 24)) }, NOW - 7 * DAY + h * HOUR + m * 60_000 + 1);
	await write(db, 'problem', 'The GPU is too hot', '90 °C', {}, NOW - 2 * DAY);
	await write(db, 'problem', 'Long ago', '', {}, NOW - 20 * DAY);
	for (let i = 0; i < 3; i++) await write(db, 'link_put', 'Lab files', `${i}.pdf`, {}, NOW - DAY);
	await saveLaptopCopy(db, { bytes: 3e9, free: 9e10 }, NOW - 2 * HOUR);
	const dumps = Array.from({ length: 9 }, (_, i) => `backups/${new Date(NOW - i * DAY).toISOString().slice(0, 10)}/peckhamr_site.sql.gz`).filter((_, i) => i !== 3);
	return { db, files: { list: async () => ['backups/last-run.json', ...dumps] } };
}

test('the week, in numbers and in words', async () => {
	const { db, files } = await week();
	const w = await readWeek(db, files, NOW);
	assert.deepEqual([w.problems, w.nights, w.links, w.jobs, w.visitors], [['The GPU is too hot'], { backed_up: 6, of: 7 }, { in: 3, out: 0 }, { done: 0, failed: 0 }, 0]);
	assert.deepEqual(w.grew.map((g) => [g.name, Math.round(g.bytes / 1024 ** 3)]), [["Cosmo's disk", 6], ['the main disk', 0]]);
	assert.equal(w.power!.kwh.toFixed(1), (0.14 * 7 * 24 * (3 / 60)).toFixed(1), 'only the minutes there are readings for');
	const m = weekMessage(w, NOW);
	assert.equal(m.title, "The rig's week: 1 problem");
	assert.deepEqual(m.body.split('\n').slice(0, 4), ['The GPU is too hot.', 'Backed up 6 of 7 nights, laptop copy 2h ago.', "+6.0 GB on Cosmo's disk.", '3 files came in through links.']);
	assert.equal(weekMessage({ ...w, problems: [] }, NOW).title, "The rig's week: nothing broke");
	db.close();
});

test('sent once a week, on Sunday evening, or up to a day late', async () => {
	const { db, files } = await week();
	const sunday = new Date(lastSending(NOW));
	assert.deepEqual([sunday.getDay(), sunday.getHours(), sunday.getTime() <= NOW, NOW - sunday.getTime() < 7 * DAY], [0, 18, true, true]);
	assert.equal(lastSending(sunday.getTime() - 1), new Date(new Date(sunday).setDate(sunday.getDate() - 7)).getTime());
	const quiet: typeof fetch = async () => new Response(null, { status: 201 });
	assert.equal(await sendWeekly(db, files, sunday.getTime() + 2 * DAY, quiet), false, 'too late: the next one');
	assert.equal(await sendWeekly(db, files, sunday.getTime(), quiet), false, 'no device yet, so not marked as sent');
	assert.equal(await db.prepare("SELECT value FROM device_state WHERE key = 'weekly_sent'").first(), null);
	db.close();
});

test("the laptop's copy: what it says, and when to worry", async () => {
	const db = openSqlite(':memory:', { migrate: ['drive'] });
	assert.equal(await readLaptopCopy(db), null);
	await saveLaptopCopy(db, { bytes: 100, free: 50, over: 10, left_out: 7 }, NOW - 6 * DAY);
	const failed = await saveLaptopCopy(db, { error: 'no room' }, NOW);
	assert.deepEqual(failed, { at: NOW - 6 * DAY, bytes: 100, free: 50, over: 10, left_out: 7, error: 'no room' }, 'a failure keeps what the last good one said');
	const worries = (at: number) => findProblems({ updated_at: NOW }, null, NOW, new Set(), { laptop: { ...failed, at } }).filter((p) => p.key === 'laptop').map((p) => `${p.title}: ${p.body}`);
	assert.deepEqual(worries(failed.at), ["The laptop hasn't copied the rig for 6 days: no room"]);
	assert.deepEqual(worries(NOW - 4 * DAY), []);
	db.close();
});
