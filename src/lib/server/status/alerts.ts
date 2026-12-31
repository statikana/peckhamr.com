/**
 * Notifications when something is wrong with the rig, sent to the devices the owner turned them on
 * for (webPush.ts). server/site/main.ts runs checkAlerts every minute.
 *
 *   - What counts as a problem: `findProblems`, from the rig's own report (status.ts), how fast its
 *     disks fill and how slow its connection got (history.ts), and the last nightly maintenance run. Each has to last a while first, so a deploy or a short burst of heat
 *     says nothing.
 *   - One message when it starts, one a day while it lasts (fewer for what can wait), one when it's over.
 *   - What is open is kept in device_state, so a restart of the site doesn't repeat messages.
 *
 * The site can't report its own death: UptimeRobot does, from outside (https://peckhamr.com/up, ops/edge).
 *
 * To try it: `systemd-run --unit=alert-test false` on the rig, wait 8 minutes, then
 * `systemctl reset-failed alert-test`.
 */
import { write } from '../platform/activity.ts';
import { connection, forecast, type Slower } from './history.ts';
import { readLaptopCopy, type LaptopCopy } from './laptopCopy.ts';
import { readLecturesSeen, signInWanted, type LecturesSeen } from '../notes/arrivals.ts';
import { taskStates, type TaskState } from '../platform/tasks.ts';
import type { RigStatus, StatusReport } from './status.ts';
import { notifyOwner, type Fetcher, type PushMessage } from '../platform/webPush.ts';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** A problem that hasn't been seen for this long is over. Shorter before it was announced. */
const OVER_MS = 10 * MIN;
const BLIP_MS = 2 * MIN;
const STATE_KEY = 'alerts';

export interface Problem {
	key: string;
	title: string;
	body: string;
	/** Has to last this long before anyone hears about it. */
	after: number;
	/** Days between two reminders while it lasts; 1 if not said. */
	every?: number;
}

export interface OpenProblem extends Omit<Problem, 'after' | 'every'> {
	since: number;
	seen: number;
	/** When it was last announced; 0 = not yet. */
	notified: number;
	/** Written into the log of what happened (activity.ts), which doesn't need a phone to reach. */
	logged?: boolean;
}

const DISK_NAMES: Record<string, string> = { '/': "The rig's main disk", '/var/lib/peckhamr/files': "Cosmo's disk" };

/** What the site knows besides the rig's report. */
interface Known {
	/** How fast each disk fills (history.ts), by where it's mounted. */
	fills?: Record<string, { perDay: number; daysLeft: number | null } | null>;
	/** The connection lately, against what's usual (history.ts). */
	net?: Slower | null;
	/** The laptop's daily copy (laptopCopy.ts). */
	laptop?: LaptopCopy | null;
	/** What the site does by itself, and how each went (platform/tasks.ts). */
	tasks?: TaskState[];
	/** When the laptop could last look for new lectures. */
	lectures?: LecturesSeen | null;
}

/** `open`: keys of announced problems. Those have to get clearly better, not just dip under the line. */
export function findProblems(
	rig: RigStatus | null,
	maintenance: StatusReport['maintenance'],
	now: number,
	open: ReadonlySet<string> = new Set(),
	{ fills = {}, net = null, laptop = null, lectures = null, tasks = [] }: Known = {}
): Problem[] {
	const out: Problem[] = [];
	const add = (key: string, title: string, body: string, minutes: number, every?: number) => out.push({ key, title, body, after: minutes * MIN, every });

	if (!rig || now - Number(rig.updated_at || 0) > 5 * MIN) {
		add('report', 'The rig stopped reporting its health', 'Until it does again, no other problem can be noticed. Look at rig-status.timer.', 5);
	} else {
		// A part that's missing from the report would silence every alert below that reads it.
		const blind = [
			!rig.disks?.length && 'how full its disks are',
			!Object.keys(rig.services ?? {}).length && 'which services run',
			!rig.failed_units && 'what failed',
			!(rig.temps?.cpu && rig.temps.nvme) && 'its temperatures',
			!rig.gpu && 'how the graphics card is',
			!rig.disk_health?.length && 'how healthy its drives are'
		].filter((x) => typeof x === 'string');
		if (blind.length) add('blind', `The rig can't tell ${blind.join(', or ')}`, 'Until it can, no alert about that works. On the rig: journalctl -u rig-status -e', 30);

		for (const d of rig.disks || []) {
			const key = `disk:${d.mount}`;
			// Space that can still be used, so a file system's own reserve counts as full.
			const full = 100 * (1 - d.avail / (d.used + d.avail || 1));
			if (full >= (open.has(key) ? 88 : 90)) add(key, `${DISK_NAMES[d.mount] || d.mount} is ${Math.floor(full)}% full`, `${Math.round(d.avail / 1024 ** 3)} GB left.`, 5);
			const f = fills[d.mount];
			if (full < 88 && f && f.daysLeft !== null && f.daysLeft < (open.has(`fills:${d.mount}`) ? 28 : 21)) {
				add(`fills:${d.mount}`, `${DISK_NAMES[d.mount] || d.mount} will be full in about ${f.daysLeft} days`, `It grows by ${(f.perDay / 1024 ** 3).toFixed(1)} GB a day. What fills it: Status, Storage.`, 60);
			}
		}

		const hot = (key: string, name: string, temp: number | null | undefined, limit: number, minutes: number) => {
			if (temp && temp >= (open.has(`temp:${key}`) ? limit - 5 : limit)) add(`temp:${key}`, `${name} is too hot: ${temp} °C`, `At or above ${limit} °C for ${minutes} minutes.`, minutes);
		};
		hot('gpu', 'The GPU', rig.gpu?.temp_c, 86, 5);
		hot('cpu', 'The processor', rig.temps?.cpu, 88, 10); // a 7800X3D slows itself down at 89
		hot('nvme', 'The main disk', rig.temps?.nvme, 80, 5);
		hot('hdd', "Cosmo's disk", rig.temps?.hdd, 55, 10);

		// Local AI is stopped on purpose while a game or a reservation has the GPU.
		const onPurpose = (name: string) => !!rig.gpu_held && name.startsWith('ollama');
		for (const [name, state] of Object.entries(rig.services || {})) {
			if (state !== 'active' && !onPurpose(name)) add(`service:${name}`, `${name} isn't running`, `Its state on the rig is "${state}". Why: journalctl -u ${name} -e`, 5);
		}
		for (const name of rig.failed_units || []) {
			if (rig.services && name in rig.services) continue;
			if (!onPurpose(name)) add(`unit:${name}`, `${name} failed`, `On the rig: journalctl -u ${name} -e`, 5);
		}

		const up = rig.site_update;
		if (up?.status === 'failed') add('update', `The site's new version ${up.sha.slice(0, 7)} isn't live`, up.message, 0);
		if (up?.status === 'held') add('update', `The site's new version ${up.sha.slice(0, 7)} waits for you`, up.message, 0);

		for (const d of rig.disk_health || []) {
			if (!d.ok) add(`health:${d.name}`, `${d.name} may be failing`, `${d.detail}. Copy what matters off it soon.`, 0);
		}
	}

	if (net && net.lately < net.usual * (open.has('net') ? 0.6 : 0.4)) {
		add('net', `The internet is slow: ${Math.round(net.lately)} Mbit/s ${net.way}`, `Over the last three tests. Usually it's ${Math.round(net.usual)}.`, 0, 7);
	}
	if (maintenance) {
		const failed = maintenance.steps.filter((s) => !s.ok);
		if (failed.length) add('maintenance', 'Nightly backup or cleanup failed', failed.map((s) => `${s.step}: ${s.error || 'failed'}`).join('\n').slice(0, 300), 0);
		// The run is skipped when the rig is off or in Windows at that hour, so one missed night is normal.
		else if (now - maintenance.at > 3 * DAY) add('maintenance', 'No nightly backup for 3 days', 'It runs at 09:17 UTC, when the rig is on.', 0);
	}
	// A laptop is closed or away for a few days now and then.
	if (laptop?.at && now - laptop.at > 5 * DAY) add('laptop', `The laptop hasn't copied the rig for ${Math.floor((now - laptop.at) / DAY)} days`, laptop.error || "It's the only copy that isn't on the rig. It runs daily, when both are on.", 0);
	for (const t of tasks) if (t.failing) add(`task:${t.name}`, `${t.name}: it keeps failing`, `${t.error}. It's one of the things the site does by itself: Status, and journalctl -u peckhamr on the rig.`, 60);
	const signIn = signInWanted(lectures, now);
	if (signIn) add('lectures', 'New lectures wait for a sign-in', `Open ${signIn} once in Firefox on the laptop. The rest happens by itself.`, 0, 4);
	return out;
}

/** "40 minutes", "5 hours", "3 days" */
const lasted = (ms: number) => (ms < 90 * MIN ? `${Math.max(1, Math.round(ms / MIN))} minutes` : ms < 2 * DAY ? `${Math.round(ms / 60 / MIN)} hours` : `${Math.round(ms / DAY)} days`);

/** What was open, plus what is wrong now: the new state and the messages to send. Pure. */
export function nextAlerts(state: OpenProblem[], problems: Problem[], now: number): { state: OpenProblem[]; send: Array<{ key: string; msg: PushMessage }>; log: Array<{ what: 'problem' | 'fixed'; title: string; detail: string }> } {
	const next: OpenProblem[] = [];
	const send: Array<{ key: string; msg: PushMessage }> = [];
	const log: Array<{ what: 'problem' | 'fixed'; title: string; detail: string }> = [];
	const message = (key: string, title: string, body: string) => send.push({ key, msg: { title, body, url: '/status', tag: `alert-${key}`, urgent: true } });

	for (const { after, every = 1, ...p } of problems) {
		const old = state.find((o) => o.key === p.key);
		const open: OpenProblem = { ...p, since: old?.since ?? now, seen: now, notified: old?.notified ?? 0, logged: old?.logged };
		if (!open.logged && now - open.since >= after) {
			open.logged = true;
			log.push({ what: 'problem', title: p.title, detail: p.body });
		}
		next.push(open);
		if (open.notified ? now - open.notified >= every * DAY : now - open.since >= after) message(p.key, p.title, p.body);
	}
	for (const old of state) {
		if (next.some((p) => p.key === old.key)) continue;
		if (now - old.seen < (old.notified || old.logged ? OVER_MS : BLIP_MS)) {
			next.push(old);
			continue;
		}
		if (old.logged) log.push({ what: 'fixed', title: old.title, detail: `after ${lasted(old.seen - old.since)}` });
		if (old.notified) message(old.key, `Over: ${old.title}`, 'Back to normal.');
	}
	return { state: next, send, log };
}

export async function readAlerts(db: Database | undefined): Promise<OpenProblem[]> {
	const row = await db?.prepare('SELECT value FROM device_state WHERE key = ?').bind(STATE_KEY).first<{ value: string }>();
	try {
		return row ? (JSON.parse(row.value) as OpenProblem[]) : [];
	} catch {
		return [];
	}
}

export async function checkAlerts(db: Database, rig: RigStatus | null, maintenance: StatusReport['maintenance'], now = Date.now(), fetcher: Fetcher = fetch) {
	const before = await readAlerts(db);
	const announced = new Set(before.filter((p) => p.notified).map((p) => p.key));
	const fills = Object.fromEntries(await Promise.all((rig?.disks ?? []).map(async (d) => [d.mount, await forecast(db, d.mount, d.avail, now)] as const)));
	const { state, send, log } = nextAlerts(before, findProblems(rig, maintenance, now, announced, { fills, net: await connection(db, now), laptop: await readLaptopCopy(db), lectures: await readLecturesSeen(db), tasks: taskStates() }), now);
	for (const e of log) await write(db, e.what, e.title, e.detail, {}, now).catch((err) => console.error('[activity]', err));
	// Only the owner can sign a device up (push_subscribe).
	const owners = send.length ? (await db.prepare('SELECT DISTINCT owner_id FROM push_subscriptions').all<{ owner_id: string }>()).results : [];
	let sent = 0;
	for (const { key, msg } of send) {
		let reached = 0;
		for (const o of owners) reached += (await notifyOwner(db, o.owner_id, msg, fetcher, now)).sent;
		sent += reached;
		const open = state.find((p) => p.key === key);
		// Nobody reached (offline, or no device yet): it stays unannounced and is tried again next minute.
		if (open && reached) open.notified = now;
	}
	const value = JSON.stringify(state);
	if (value !== JSON.stringify(before))
		await db
			.prepare('INSERT INTO device_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
			.bind(STATE_KEY, value, now)
			.run();
	return { open: state, messages: send.map((s) => s.msg.title), sent };
}
