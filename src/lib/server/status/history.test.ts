import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openSqlite } from '../platform/sqlite.ts';
import { connection, forecast, pruneReadings, record, series, uptime } from './history.ts';
import { findProblems } from './alerts.ts';
import { cost, wattsNow } from './power.ts';
import type { RigStatus } from './status.ts';

const DAY = 86_400_000;
const MIN = 60_000;
const START = Date.UTC(2026, 11, 1);
const rig = (more: Partial<RigStatus> = {}): RigStatus => ({ updated_at: 0, gpu: { name: '4090', util: 0, mem_used_mb: 0, mem_total_mb: 1, temp_c: 40, power_w: 20 }, cpu_w: 25, services: { magic: 'active' }, disks: [{ mount: '/', size: 100e9, used: 10e9, avail: 90e9 }], ...more });

test('readings in five-minute and hourly steps, a speed test counted once', async () => {
	const db = openSqlite(':memory:', { migrate: ['drive'] });
	const speed = { at: START + 2 * MIN, down_mbps: 200, up_mbps: 20, ping_ms: 40, jitter_ms: 5, peers: [] };
	for (let i = 0; i < 10; i++) await record(db, rig({ gpu: { ...rig().gpu!, power_w: i < 5 ? 20 : 120 }, speed }), START + i * MIN);
	const fine = await series(db, 'power.gpu', 'm', START);
	assert.deepEqual(fine.map((p) => [p.at - START, p.avg, p.n]), [[0, 20, 5], [5 * MIN, 120, 5]]);
	const [hour] = await series(db, 'power.gpu', 'h', START);
	assert.deepEqual([hour.avg, hour.lo, hour.hi, hour.n], [70, 20, 120, 10]);
	assert.equal((await series(db, 'net.down', 'h', START))[0].n, 1);
	const count = async (span: string) => (await db.prepare('SELECT COUNT(*) AS n FROM readings WHERE span = ?').bind(span).first<{ n: number }>())!.n;
	const hourly = await count('h');
	assert.ok((await pruneReadings(db, START + 4 * DAY)) > hourly);
	assert.deepEqual([await count('m'), await count('h')], [0, hourly], 'only the fine ones go');
	db.close();
});

test('uptime by day: a stopped service, and minutes nobody wrote down', async () => {
	const db = openSqlite(':memory:', { migrate: ['drive'] });
	const now = START + 2 * DAY;
	// Day one: every minute, Magic down for the second half. Day two: only the first six hours.
	for (let m = 0; m < 1440; m += 1) await record(db, rig({ services: { magic: m < 720 ? 'active' : 'failed' } }), START + m * MIN);
	for (let m = 0; m < 360; m += 1) await record(db, rig(), START + DAY + m * MIN);
	const up = new Map((await uptime(db, 2, now - 1)).map((u) => [u.service, u]));
	assert.deepEqual(up.get('magic')!.days.map((d) => d && Math.round(d * 100)), [50, 100]);
	assert.deepEqual(up.get('site')!.days.map((d) => d && Math.round(d * 100)), [100, 25], 'eighteen hours without a word');
	db.close();
});

test('when a disk fills up', async () => {
	const db = openSqlite(':memory:', { migrate: ['drive'] });
	for (let d = 0; d < 8; d++) await record(db, rig({ disks: [{ mount: '/', size: 100e9, used: 10e9 + d * 2e9, avail: 80e9 }] }), START + d * DAY);
	const f = (await forecast(db, '/', 80e9, START + 8 * DAY))!;
	assert.equal(Math.round(f.perDay / 1e9), 2);
	assert.equal(f.daysLeft, 40);
	assert.equal(await forecast(db, '/srv', 1, START), null);
	assert.equal(await forecast(db, '/', 80e9, START + 23 * DAY), null, 'too few days to say');
	db.close();
});

test('one big copy is not a trend', async () => {
	const db = openSqlite(':memory:', { migrate: ['drive'] });
	const used = [10, 10.1, 10.2, 110, 110.1, 110.2, 110.3, 110.4]; // 100 GB of models on the fourth day
	for (const [d, gb] of used.entries()) await record(db, rig({ disks: [{ mount: '/', size: 700e9, used: gb * 1e9, avail: 600e9 }] }), START + d * DAY);
	const f = (await forecast(db, '/', 600e9, START + 8 * DAY))!;
	assert.ok(f.perDay < 1e9, `${f.perDay / 1e9} GB a day`);
	assert.ok(f.daysLeft === null || f.daysLeft > 365);
	db.close();
});

test('watts at the wall and what a month of them costs', () => {
	assert.equal(wattsNow(rig()).total, 89);
	assert.equal(wattsNow({ gpu: null, cpu_w: 25 }).total, null);
	assert.equal(cost(100, 730).toFixed(2), '13.26');
});

test('a disk weeks from full is a problem long before 90%', async () => {
	const { findProblems } = await import('./alerts.ts');
	const now = START;
	const r = rig({ updated_at: now });
	const keys = (fills: Record<string, { perDay: number; daysLeft: number | null }>, open: string[] = []) => findProblems(r, { at: now, ok: true, steps: [] }, now, new Set(open), { fills }).map((p) => p.key).filter((k) => k !== 'blind');
	assert.deepEqual(keys({ '/': { perDay: 5e9, daysLeft: 18 } }), ['fills:/']);
	assert.deepEqual(keys({ '/': { perDay: 5e9, daysLeft: 25 } }), []);
	assert.deepEqual(keys({ '/': { perDay: 5e9, daysLeft: 25 } }, ['fills:/']), ['fills:/'], 'announced, it stays until it is clearly better');
	assert.deepEqual(keys({ '/': { perDay: 0, daysLeft: null } }), []);
});

test('a slow connection is told from a slow hour, once there are two weeks to compare with', async () => {
	const at = (test: number) => START + test * 4 * 3600_000;
	const after = async (tests: number, down: (i: number) => number, up = 22) => {
		const db = openSqlite(':memory:', { migrate: ['drive'] });
		for (let i = 0; i < tests; i++) await record(db, rig({ speed: { at: at(i), down_mbps: down(i), up_mbps: up, ping_ms: 50, jitter_ms: 5, peers: [] } }), at(i));
		const net = await connection(db, at(tests - 1) + MIN);
		db.close();
		const titles = (open: string[]) => findProblems(rig({ updated_at: START }), null, START, new Set(open), { net }).flatMap((p) => (p.key === 'net' ? [p.title] : []));
		return [net && Math.round((net.lately / net.usual) * 100), titles([]), titles(['net'])];
	};
	assert.deepEqual(await after(60, () => 5), [null, [], []], 'ten days in');
	assert.deepEqual(await after(100, (i) => (i > 96 ? 50 : 200)), [25, ['The internet is slow: 50 Mbit/s download'], ['The internet is slow: 50 Mbit/s download']]);
	assert.deepEqual(await after(100, (i) => (i === 99 ? 20 : 200)), [70, [], []], 'one slow test');
	assert.deepEqual((await after(100, (i) => (i > 96 ? 100 : 200))).map((x) => (Array.isArray(x) ? x.length : x)), [50, 0, 1], 'better, but not over yet');
});
