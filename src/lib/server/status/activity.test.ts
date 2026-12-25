import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sentence } from '../../status/activity.ts';
import { currentRequest } from '../platform/current.ts';
import { replaceServices } from '../platform/services.ts';
import { openSqlite } from '../platform/sqlite.ts';
import { nextAlerts } from './alerts.ts';
import { KINDS, note, noteVersion, pruneActivity, readActivity, write, type What } from './activity.ts';

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 25, 10);

test('the same thing within an hour is one line that counts up', async () => {
	const db = openSqlite(':memory:', { migrate: ['drive'] });
	for (const [i, name] of ['a.pdf', 'b.pdf', 'a.pdf'].entries()) await write(db, 'link_get', 'Lab files', name, { device: 'iPhone · Safari' }, T0 + i * 60_000);
	await write(db, 'link_get', 'Lab files', 'a.pdf', { device: 'Linux · Firefox' }, T0);
	await write(db, 'link_get', 'Lab files', 'c.pdf', { device: 'iPhone · Safari' }, T0 + HOUR);
	const all = await readActivity(db, null, T0 + 9 * HOUR);
	assert.deepEqual(all.map((e) => [e.device, e.n, e.details]), [
		['iPhone · Safari', 1, ['c.pdf']],
		['iPhone · Safari', 3, ['a.pdf', 'b.pdf']],
		['Linux · Firefox', 1, ['a.pdf']]
	]);
	assert.deepEqual([all[1].at, all[1].last], [T0, T0 + 120_000]);
	for (let i = 0; i < 30; i++) await write(db, 'rig_open', 'Ryan', `/srv/${i}`, {}, T0);
	const [looked] = await readActivity(db, 'rig', T0 + HOUR);
	assert.equal(looked.details.length, 8);
	assert.match(sentence(looked).did, /\/srv\/7 and 22 more$/);
	assert.equal((await readActivity(db, 'links', T0 + HOUR)).length, 2, 'one kind, before a moment');
	assert.equal(await pruneActivity(db, T0 + 500 * 24 * HOUR), 4);
	db.close();
});

test('who asked comes from the request being answered', async () => {
	const db = openSqlite(':memory:', { migrate: ['drive'] });
	replaceServices({ site: db });
	const from = (headers: Record<string, string>, what: What = 'token') => currentRequest.run(new Request('http://x/', { headers }), async () => note(what, 'CLI'));
	await from({ 'user-agent': 'cosmo-cli/1 (linux)', 'x-peckhamr-cf': '{"city":"Ann Arbor","country":"US"}' });
	await from({ 'user-agent': 'Mozilla/5.0 (iPhone) Safari/604', 'x-peckhamr-via': 'tailnet' }, 'link_open');
	note('gpu', 'Ryan', 'no request at all');
	await new Promise((r) => setTimeout(r, 20));
	const by = new Map((await readActivity(db, null, Date.now() + 1000)).map((e) => [e.what, [e.device, e.place]]));
	assert.deepEqual(Object.fromEntries(by), { token: ['cosmo-cli/1', 'Ann Arbor, US'], link_open: ['iPhone · Safari', 'Tailscale'], gpu: ['', ''] });
	replaceServices({ site: undefined });
	assert.doesNotThrow(() => note('token', 'nowhere to write'));
	db.close();
});

test('a problem is logged once, and once more when it is over', () => {
	const hot = { key: 'temp:gpu', title: 'The GPU is too hot', body: '91 °C', after: 5 * 60_000 };
	let state: ReturnType<typeof nextAlerts>['state'] = [];
	const log: string[] = [];
	for (let m = 0; m < 60; m++) {
		const r = nextAlerts(state, m < 20 ? [hot] : [], T0 + m * 60_000);
		state = r.state; // nobody's phone was reached, so it stays unannounced
		log.push(...r.log.map((e) => `${m} ${e.what} ${e.detail}`));
	}
	assert.deepEqual(log, ['5 problem 91 °C', '29 fixed after 19 minutes']);
});

test('a version once, however often the site restarts', async () => {
	const db = openSqlite(':memory:', { migrate: ['drive'] });
	for (const [i, v] of ['aaaa', 'aaaa', 'bbbb', 'bbbb'].entries()) await noteVersion(db, v, T0 + i * 2 * HOUR);
	assert.deepEqual((await readActivity(db, 'problems', T0 + 99 * HOUR)).map((e) => e.subject), ['bbbb', 'aaaa']);
	db.close();
});

test('every kind of line has its sentence', () => {
	for (const what of Object.values(KINDS).flat()) {
		const s = sentence({ what, subject: 'X', device: '', place: '', at: T0, last: T0, n: 1, details: ['y'] });
		assert.ok(s.did || s.who, what);
	}
});
