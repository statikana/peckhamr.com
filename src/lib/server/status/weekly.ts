/**
 * The week in a few lines, from what the site writes down anyway: sent to the owner's devices on
 * Sunday evening, and on top of /status/log at any time.
 */
import { ago, bytes } from '../../status/format.ts';
import { OWNER_USER_ID } from '../auth/owner.ts';
import { BACKUP_PREFIX } from '../platform/backups.ts';
import { notifyOwner, type Fetcher } from '../platform/webPush.ts';
import { readActivity } from '../platform/activity.ts';
import { series, uptime } from './history.ts';
import { readLaptopCopy, type LaptopCopy } from './laptopCopy.ts';
import { cost } from './power.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SENT_KEY = 'weekly_sent';
/** Sunday, six in the evening, where the rig is. */
const [SEND_DAY, SEND_HOUR] = [0, 18];
const DISKS: Array<[mount: string, name: string]> = [
	['/var/lib/peckhamr/files', "Cosmo's disk"],
	['/', 'the main disk']
];

export interface Week {
	/** What went wrong, newest first. */
	problems: string[];
	/** How much of the time the site was there; null without readings. */
	up: number | null;
	/** Nights with a dump of the database, and how many there could have been. */
	nights: { backed_up: number; of: number };
	laptop: LaptopCopy | null;
	/** Bytes more (or fewer) on each disk. */
	grew: Array<{ name: string; bytes: number }>;
	jobs: { done: number; failed: number };
	/** Files that came in and went out through links. */
	links: { in: number; out: number };
	visitors: number;
	power: { kwh: number; dollars: number } | null;
	/** Average internet speed, Mbit/s. */
	net: { down: number; up: number } | null;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export async function readWeek(db: Database, files: Pick<FileStore, 'list'>, now: number): Promise<Week> {
	const from = now - 7 * DAY;
	const count = (sql: string) => db.prepare(sql).bind(from).first<{ n: number }>().then((r) => Number(r?.n ?? 0));
	const [log, up, dumps, laptop, watts, down, upload, done, failed, visitors, ...disks] = await Promise.all([
		readActivity(db, null, now + 1, 5000),
		uptime(db, 7, now),
		files.list(BACKUP_PREFIX),
		readLaptopCopy(db),
		series(db, 'power.total', 'h', from),
		series(db, 'net.down', 'h', from),
		series(db, 'net.up', 'h', from),
		// Reading pages for search is housekeeping, not something anyone asked for.
		count("SELECT COUNT(*) AS n FROM studio_jobs WHERE updated_at >= ? AND status = 'converted' AND op <> 'read_pages'"),
		count(`SELECT COUNT(*) AS n FROM studio_jobs WHERE updated_at >= ? AND status = 'error' AND summary_json NOT LIKE '%"Cancelled"%'`),
		count('SELECT COUNT(DISTINCT visitor_id) AS n FROM page_views WHERE ts >= ? AND is_bot = 0 AND is_owner = 0'),
		...DISKS.map(([mount]) => series(db, `disk.${mount}.used`, 'h', from))
	]);
	const week = log.filter((e) => e.last >= from);
	const times = (what: string) => week.filter((e) => e.what === what).reduce((s, e) => s + e.n, 0);
	// Dumps carry their UTC date, and are made once a day.
	const days = [...new Set(dumps.map((k) => k.slice(BACKUP_PREFIX.length).split('/')[0]).filter((d) => /^\d{4}-\d\d-\d\d$/.test(d)))].sort();
	const recent = days.filter((d) => Date.parse(d) > from - DAY / 2);
	const since = days.length ? Math.ceil((now - Date.parse(days[0])) / DAY) : 7;
	const kwh = watts.reduce((s, p) => s + (p.avg * Math.min(1, p.n / 60)) / 1000, 0);
	const [d, u] = [mean(down.map((p) => p.avg)), mean(upload.map((p) => p.avg))];
	return {
		problems: week.filter((e) => e.what === 'problem').map((e) => e.subject),
		up: up.find((x) => x.service === 'site')?.share ?? null,
		nights: { backed_up: Math.min(7, recent.length), of: Math.min(7, Math.max(since, recent.length)) },
		laptop,
		grew: DISKS.flatMap(([, name], i) => (disks[i].length > 1 ? [{ name, bytes: disks[i].at(-1)!.avg - disks[i][0].avg }] : [])),
		jobs: { done, failed },
		links: { in: times('link_put'), out: times('link_get') },
		visitors,
		power: watts.length ? { kwh, dollars: cost(kwh * 1000, 1) } : null,
		net: d === null || u === null ? null : { down: d, up: u }
	};
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const signed = (n: number) => `${n < 0 ? '−' : '+'}${bytes(Math.abs(n))}`;

/** The same week as a notification: what matters first, one thing a line. */
export function weekMessage(w: Week, now: number): { title: string; body: string } {
	const some = w.problems.slice(0, 2).join(', ');
	const lines = [
		w.problems.length ? `${some}${w.problems.length > 2 ? ` and ${w.problems.length - 2} more` : ''}.` : '',
		`Backed up ${w.nights.backed_up} of ${plural(w.nights.of, 'night')}${w.laptop?.at ? `, laptop copy ${ago(w.laptop.at, now)}` : ''}.`,
		w.grew.filter((g) => Math.abs(g.bytes) >= 100 * 1024 ** 2).map((g) => `${signed(g.bytes)} on ${g.name}`).join(', '),
		[w.jobs.done || w.jobs.failed ? `${plural(w.jobs.done, 'job')} done${w.jobs.failed ? `, ${w.jobs.failed} failed` : ''}` : '', w.links.in ? `${plural(w.links.in, 'file')} came in through links` : ''].filter(Boolean).join(', '),
		[plural(w.visitors, 'visitor'), w.power ? `$${w.power.dollars.toFixed(2)} of power` : '', w.up !== null ? `up ${(Math.floor(w.up * 1000) / 10).toFixed(1)}%` : ''].filter(Boolean).join(', ')
	];
	return {
		title: `The rig's week: ${w.problems.length ? plural(w.problems.length, 'problem') : 'nothing broke'}`,
		body: lines
			.filter(Boolean)
			.map((l) => (l.endsWith('.') ? l : `${l}.`))
			.join('\n')
	};
}

/** The Sunday evening before (or at) `now`. */
export function lastSending(now: number): number {
	const d = new Date(now);
	d.setHours(SEND_HOUR, 0, 0, 0);
	d.setDate(d.getDate() - ((d.getDay() - SEND_DAY + 7) % 7));
	if (d.getTime() > now) d.setDate(d.getDate() - 7);
	return d.getTime();
}

/** Called every minute. Late is fine for a day (the rig may be off, or in Windows), then it waits for the next. */
export async function sendWeekly(db: Database, files: Pick<FileStore, 'list'>, now: number, fetcher: Fetcher = fetch): Promise<boolean> {
	const due = lastSending(now);
	if (now - due > DAY) return false;
	const row = await db.prepare('SELECT value FROM device_state WHERE key = ?').bind(SENT_KEY).first<{ value: string }>();
	if (Number(row?.value ?? 0) >= due) return false;
	const { title, body } = weekMessage(await readWeek(db, files, now), now);
	const { sent } = await notifyOwner(db, OWNER_USER_ID, { title, body, url: '/status/log', tag: 'weekly' }, fetcher, now);
	if (!sent) return false; // nobody reached: tried again next minute
	await db.prepare('INSERT INTO device_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').bind(SENT_KEY, String(due), now).run();
	return true;
}
