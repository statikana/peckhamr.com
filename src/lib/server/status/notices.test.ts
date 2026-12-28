import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { replaceServices } from '../platform/services.ts';
import type { PushMessage } from '../platform/webPush.ts';
import { passOnNotices, readNotice } from './notices.ts';

const NOW = Date.parse('2026-12-28T06:00:00Z');
const db = {} as Database;
let dir: string, told: PushMessage[], devices: number;

before(() => {
	dir = mkdtempSync(join(tmpdir(), 'notices-'));
	replaceServices({ env: { RIG_NOTICES: dir } });
});
after(() => (replaceServices(null), rmSync(dir, { recursive: true })));
beforeEach(() => {
	readdirSync(dir).forEach((f) => rmSync(join(dir, f)));
	[told, devices] = [[], 1];
});

const tell = (async (_db: unknown, _id: unknown, m: PushMessage) => (told.push(m), { sent: devices, removed: 0 })) as unknown as Parameters<typeof passOnNotices>[3];
const leave = (name: string, what: unknown, age = 0) => {
	writeFileSync(join(dir, name), typeof what === 'string' ? what : JSON.stringify(what));
	utimesSync(join(dir, name), (NOW - age) / 1000, (NOW - age) / 1000);
};

test('each notice is sent once, oldest first', async () => {
	leave('2.json', { title: 'Second', url: 'https://example.com/list' });
	leave('1.json', { title: 'First', body: 'More about it', url: '/cosmo', tag: 'one', urgent: true });
	leave('.3.json', { title: 'Still being written' });
	assert.equal(await passOnNotices(db, 'owner', NOW, tell), 2);
	assert.equal(await passOnNotices(db, 'owner', NOW, tell), 0);
	assert.deepEqual(told, [
		{ title: 'First', body: 'More about it', url: '/cosmo', tag: 'one', urgent: true },
		{ title: 'Second', body: '', url: 'https://example.com/list', urgent: false }
	]);
	assert.deepEqual(readdirSync(dir), ['.3.json']);
});

test('one that reached nobody is tried again, for a day', async () => {
	devices = 0;
	leave('a.json', { title: 'A' }, 60_000);
	assert.equal(await passOnNotices(db, 'owner', NOW, tell), 0);
	assert.deepEqual(readdirSync(dir), ['a.json']);
	await passOnNotices(db, 'owner', NOW + 25 * 60 * 60_000, tell);
	assert.deepEqual(readdirSync(dir), []);
});

test('what isn’t a notice goes, and nothing is sent', async () => {
	leave('a.json', 'not json');
	leave('b.json', { body: 'no title' });
	leave('c.json', { title: 'x'.repeat(20_000) });
	symlinkSync('/etc/hostname', join(dir, 'd.json'));
	assert.equal(await passOnNotices(db, 'owner', NOW, tell), 0);
	assert.deepEqual([told, readdirSync(dir)], [[], []]);
});

test('a tap opens this site or an https page, nothing else', () => {
	const url = (u: unknown) => readNotice(JSON.stringify({ title: 'T', url: u }))?.url;
	assert.deepEqual(['/status/runs/', 'https://example.com/'].map(url), ['/status/runs/', 'https://example.com/']);
	for (const bad of ['//example.com', 'javascript:alert(1)', 'http://example.com', undefined, 5]) assert.equal(url(bad), '/status');
});

test('without the folder there’s nothing to do', async () => {
	replaceServices({ env: { RIG_NOTICES: join(dir, 'missing') } });
	assert.equal(await passOnNotices(db, 'owner', NOW, tell), 0);
	replaceServices({ env: { RIG_NOTICES: dir } });
});
