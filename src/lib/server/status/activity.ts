/**
 * One log of who did what: sign-ins, what tokens and links were used for, looks at the rig's own
 * disks, and what broke and when it was over. The code that does each thing writes it down; it's
 * read on /status/log and in the weekly summary (weekly.ts).
 *
 * The same thing by the same subject on the same device within an hour is one line that counts up,
 * so opening thirty files doesn't bury the rest. Logging never stops or fails what it logs.
 */
import { currentRequest } from '../platform/current.ts';
import { inferDeviceLabel } from '../platform/http.ts';
import { services } from '../platform/services.ts';

const HOUR = 3_600_000;
const KEPT_DAYS = 400;

/** What can happen, by the filter on the page it belongs to. */
export const KINDS = {
	people: ['signin', 'signin_failed', 'keys', 'deleted', 'gpu', 'notes'],
	links: ['link_open', 'link_get', 'link_put', 'link_change', 'token'],
	rig: ['rig_open', 'rig_refused', 'rig_outside'],
	problems: ['problem', 'fixed', 'version']
} as const;
export type Kind = keyof typeof KINDS;
export type What = (typeof KINDS)[Kind][number];

export interface Entry {
	what: What;
	subject: string;
	device: string;
	place: string;
	at: number;
	last: number;
	n: number;
	/** What it was about, eight at most. */
	details: string[];
}

/** "Ann Arbor, US" from Cloudflare, "Tailscale", or nothing for the rig's own programs. */
function placeOf(h: Headers): string {
	if (h.get('x-peckhamr-via') === 'tailnet') return 'Tailscale';
	try {
		const cf = JSON.parse(h.get('x-peckhamr-cf') || '{}') as { city?: string; country?: string };
		return [cf.city, cf.country].filter(Boolean).join(', ').slice(0, 80);
	} catch {
		return '';
	}
}

/** Somebody who hasn't signed in and has no link. */
export const STRANGER = 'Somebody';

/**
 * "iPhone · Safari" for a browser, and what a program calls itself ("cosmo-cli/1"). A stranger can
 * call it anything, and every name would be a line of its own, so theirs is only "A program".
 */
function deviceOf(h: Headers, subject: string): string {
	const ua = h.get('user-agent') || '';
	if (ua.startsWith('Mozilla/')) return inferDeviceLabel(ua);
	return subject === STRANGER ? 'A program' : ua.split(' ')[0].slice(0, 40);
}

export async function write(db: Database, what: What, subject: string, detail = '', from: { device?: string; place?: string } = {}, now = Date.now()): Promise<void> {
	await db
		.prepare(
			`INSERT INTO activity (hour, what, subject, device, place, at, last, details) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT (hour, what, subject, device) DO UPDATE SET n = n + 1, last = excluded.last,
			   place = CASE WHEN excluded.place <> '' THEN excluded.place ELSE place END,
			   details = CASE
			     WHEN excluded.details = '[]' OR json_array_length(activity.details) >= 8
			       OR EXISTS (SELECT 1 FROM json_each(activity.details) d WHERE d.value = json_extract(excluded.details, '$[0]')) THEN activity.details
			     ELSE json_insert(activity.details, '$[#]', json_extract(excluded.details, '$[0]')) END`
		)
		.bind(now - (now % HOUR), what, subject.slice(0, 120), from.device ?? '', from.place ?? '', now, now, detail ? JSON.stringify([detail.slice(0, 160)]) : '[]')
		.run();
}

/** Writes a line about the request being answered. Returns at once, and never throws. */
export function note(what: What, subject: string, detail = '', device?: string): void {
	const h = currentRequest.getStore()?.headers;
	Promise.resolve()
		.then(() => write(services().site, what, subject, detail, { device: device ?? (h ? deviceOf(h, subject) : ''), place: h ? placeOf(h) : '' }))
		.catch((err) => {
			if (process.env.NODE_ENV === 'production') console.error('[activity]', what, err);
		});
}

/** The newest lines, of one kind or all, before a moment. */
export async function readActivity(db: Database, kind: Kind | null, before: number, limit = 200): Promise<Entry[]> {
	const whats = kind ? KINDS[kind] : [];
	const { results } = await db
		.prepare(`SELECT what, subject, device, place, at, last, n, details FROM activity WHERE last < ? ${kind ? `AND what IN (${whats.map(() => '?').join(', ')})` : ''} ORDER BY last DESC LIMIT ?`)
		.bind(before, ...whats, limit)
		.all<Omit<Entry, 'details'> & { details: string }>();
	return results.map((r) => ({ ...r, details: JSON.parse(r.details) as string[] }));
}

/** At startup: a line when this is another version than the last time. */
export async function noteVersion(db: Database, version: string, now = Date.now()): Promise<void> {
	const last = await db.prepare("SELECT subject FROM activity WHERE what = 'version' ORDER BY last DESC LIMIT 1").first<{ subject: string }>();
	if (last?.subject !== version) await write(db, 'version', version, '', {}, now);
}

export async function pruneActivity(db: Database, now: number): Promise<number> {
	return (await db.prepare('DELETE FROM activity WHERE hour < ?').bind(now - KEPT_DAYS * 24 * HOUR).run()).meta.changes ?? 0;
}
