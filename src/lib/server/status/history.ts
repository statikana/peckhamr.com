/**
 * The rig's readings over time: power, temperatures, disks, services and the connection. Taken once
 * a minute from the rig's report (record), kept in steps of five minutes and an hour. Where there's
 * nothing, nobody was there to write it: the rig was off, in Windows, or the site was down.
 *
 * Metrics: power.gpu, power.cpu, power.total (W, estimated), temp.*, gpu.util, disk.<mount>.used,
 * up.<service> (1 up, 0 down), up.site (always 1), net.down, net.up (Mbit/s), net.ping (ms).
 */
import { wattsNow } from './power.ts';
import type { RigStatus } from './status.ts';

const STEP = { m: 5 * 60_000, h: 3600_000 } as const;
export type Span = keyof typeof STEP;
const KEEP_FINE_MS = 3 * 86_400_000;

export interface Point {
	at: number;
	avg: number;
	lo: number;
	hi: number;
	n: number;
}

/** What one report says, as metrics. A speed test counts once, at its own time. */
export function readingsOf(rig: RigStatus, now: number): Array<{ metric: string; value: number; at: number }> {
	const out: Array<{ metric: string; value: number; at: number }> = [{ metric: 'up.site', value: 1, at: now }];
	const add = (metric: string, value: number | null | undefined, at = now) => {
		if (typeof value === 'number' && Number.isFinite(value)) out.push({ metric, value, at });
	};
	const w = wattsNow(rig);
	add('power.gpu', w.gpu);
	add('power.cpu', w.cpu);
	add('power.total', w.total);
	add('gpu.util', rig.gpu?.util);
	for (const [k, v] of Object.entries({ gpu: rig.gpu?.temp_c, ...rig.temps })) add(`temp.${k}`, v);
	for (const d of rig.disks ?? []) add(`disk.${d.mount}.used`, d.used);
	for (const [s, state] of Object.entries(rig.services ?? {})) add(`up.${s}`, state === 'active' || state === 'activating' || (rig.gpu_held && s === 'ollama') ? 1 : 0);
	if (rig.speed) {
		add('net.down', rig.speed.down_mbps, rig.speed.at);
		add('net.up', rig.speed.up_mbps, rig.speed.at);
		add('net.ping', rig.speed.ping_ms, rig.speed.at);
	}
	return out;
}

export async function record(db: Database, rig: RigStatus, now: number): Promise<void> {
	const all = readingsOf(rig, now);
	// The report repeats the last speed test until the next one: it counts once.
	const speedStep = Math.floor((rig.speed?.at ?? 0) / STEP.m) * STEP.m;
	const news = now - speedStep < 86_400_000 && !(await db.prepare("SELECT 1 AS x FROM readings WHERE metric = 'net.down' AND span = 'm' AND at = ?").bind(speedStep).first());
	const rows = all.filter((r) => !r.metric.startsWith('net.') || news);
	await db.batch(
		rows.flatMap((r) =>
			(['m', 'h'] as const).map((span) =>
				db
					.prepare(
						`INSERT INTO readings (metric, span, at, n, total, lo, hi) VALUES (?, ?, ?, 1, ?, ?, ?)
						 ON CONFLICT(metric, span, at) DO UPDATE SET n = n + 1, total = total + excluded.total, lo = MIN(lo, excluded.lo), hi = MAX(hi, excluded.hi)`
					)
					.bind(r.metric, span, Math.floor(r.at / STEP[span]) * STEP[span], r.value, r.value, r.value)
			)
		)
	);
}

/** Nightly: the fine steps are only for the last few days. */
export async function pruneReadings(db: Database, now: number): Promise<number> {
	const res = await db.prepare("DELETE FROM readings WHERE span = 'm' AND at < ?").bind(now - KEEP_FINE_MS).run();
	return res.meta.changes ?? 0;
}

export async function series(db: Database, metric: string, span: Span, from: number, to = Number.MAX_SAFE_INTEGER): Promise<Point[]> {
	const { results } = await db.prepare('SELECT at, n, total, lo, hi FROM readings WHERE metric = ? AND span = ? AND at >= ? AND at < ? ORDER BY at').bind(metric, span, from, to).all<{ at: number; n: number; total: number; lo: number; hi: number }>();
	return results.map((r) => ({ at: r.at, avg: r.total / r.n, lo: r.lo, hi: r.hi, n: r.n }));
}

export interface Uptime {
	service: string;
	/** Per day, oldest first: the share of the day it was up, or null when there are no readings. */
	days: Array<number | null>;
	/** Over the whole time with readings. */
	share: number;
}

/**
 * How much of each day each service was up. An hour in the past with fewer than 60 readings counts
 * the missing minutes as down for the site itself (nobody was there to write), and not at all for
 * the others (nobody knows).
 */
export async function uptime(db: Database, days: number, now: number): Promise<Uptime[]> {
	const DAY = 86_400_000;
	const today = Math.floor(now / DAY) * DAY;
	const from = today - (days - 1) * DAY;
	const { results } = await db.prepare("SELECT metric, at, n, total FROM readings WHERE span = 'h' AND metric LIKE 'up.%' AND at >= ? AND at <= ? ORDER BY at").bind(from, now).all<{ metric: string; at: number; n: number; total: number }>();
	// Readings began partway through their first hour: as many minutes before its end as it has readings.
	const begin = results.find((r) => r.metric === 'up.site');
	const first = begin ? begin.at + Math.max(0, 60 - begin.n) * 60_000 : now;
	const by = new Map<string, Array<{ up: number; of: number }>>();
	const cell = (metric: string, at: number) => {
		if (!by.has(metric)) by.set(metric, Array.from({ length: days }, () => ({ up: 0, of: 0 })));
		return by.get(metric)![Math.floor((at - from) / DAY)];
	};
	for (const r of results) {
		const c = cell(r.metric, r.at);
		c.up += r.total;
		c.of += r.n;
	}
	const site = by.get('up.site');
	if (site) {
		// Minutes since readings began that nobody wrote down.
		site.forEach((c, i) => {
			const dayStart = Math.max(from + i * DAY, first);
			const dayEnd = Math.min(from + (i + 1) * DAY, now);
			c.of = Math.max(c.of, Math.floor((dayEnd - dayStart) / 60_000));
		});
	}
	return [...by].map(([metric, cells]) => {
		const [up, of] = cells.reduce(([a, b], c) => [a + c.up, b + c.of], [0, 0]);
		return { service: metric.slice(3), days: cells.map((c) => (c.of > 0 ? Math.min(1, c.up / c.of) : null)), share: of ? Math.min(1, up / of) : 1 };
	});
}

/**
 * How fast a disk fills, and in how many days it's full at that rate: the average daily change over
 * the last three weeks, without the two biggest rises and the two biggest falls, so one big copy or
 * cleanup isn't taken for a habit. Null until there's a week to go by.
 */
export async function forecast(db: Database, mount: string, free: number, now: number): Promise<{ perDay: number; daysLeft: number | null } | null> {
	const DAY = 86_400_000;
	const points = await series(db, `disk.${mount}.used`, 'h', now - 21 * DAY);
	const days = [...new Map(points.map((p) => [Math.floor(p.at / DAY), p.avg]))]; // each day's last hour
	if (days.length < 7) return null;
	const changes = days
		.slice(1)
		.map(([day, used], i) => (used - days[i][1]) / (day - days[i][0]))
		.sort((a, b) => a - b)
		.slice(2, -2);
	const perDay = changes.reduce((sum, c) => sum + c, 0) / changes.length;
	return { perDay, daysLeft: perDay > 1024 * 1024 ? Math.floor(free / perDay) : null };
}

export interface Slower {
	/** The way it's slow, and how fast it is lately and usually, in Mbit/s. */
	way: 'download' | 'upload';
	lately: number;
	usual: number;
}

/**
 * The connection's last three tests (about half a day) against the middle one of the three weeks
 * before. Null while there aren't two weeks to compare with, or when the last test is a day old.
 */
export async function connection(db: Database, now: number): Promise<Slower | null> {
	const DAY = 86_400_000;
	let worst: Slower | null = null;
	for (const [metric, way] of [['net.down', 'download'], ['net.up', 'upload']] as const) {
		const tests = await series(db, metric, 'h', now - 22 * DAY);
		const [last, before] = [tests.slice(-3), tests.slice(0, -3)];
		if (before.length < 40 || now - before[0].at < 14 * DAY || now - last[2].at > DAY) return null;
		const usual = before.map((p) => p.avg).sort((a, b) => a - b)[Math.floor(before.length / 2)];
		const lately = last.reduce((sum, p) => sum + p.avg, 0) / 3;
		if (!worst || lately / usual < worst.lately / worst.usual) worst = { way, lately, usual };
	}
	return worst;
}
