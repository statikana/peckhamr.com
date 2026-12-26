/**
 * Who has the rig's GPU, and what waits for it.
 *
 * The rig decides (~/nixos/modules/rig/gpu/gpu.nix): while a game streams, or someone has reserved the
 * card, local AI is stopped and the job runner waits. A reservation is a file in a folder the rig
 * watches; the site and the `gpu` command on the rig both leave it there. The rest is the job
 * queue: the runner does one media job at a time, so what's waiting takes the sum of its parts.
 */
import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { env } from '../platform/services.ts';

const MAX_HOURS = 24;

export interface GpuHold {
	by: 'game' | 'reservation';
	why: string;
	since: number;
	/** Null: until the game, or the program it was reserved for, ends. */
	until: number | null;
	/** One of his scripts has it (runs.ts). */
	run?: boolean;
}

export interface GpuJob {
	id: string;
	op: string;
	name: string;
	pct: number;
	what: string;
	left_s: number;
	batch: boolean;
}

export interface GpuState {
	hold: GpuHold | null;
	running: GpuJob[];
	waiting: GpuJob[];
	/** Until the last one is done, if nothing else comes. */
	left_s: number;
	/** Batches, by kind: how many are done (in the last day) of how many. */
	batches: Array<{ op: string; done: number; total: number; left_s: number }>;
}

const file = (name: string, fallback: string) => env(name) || fallback;
const heldFile = () => file('RIG_GPU_HELD', '/run/rig-gpu/held');
const askFile = () => file('RIG_GPU_ASK', '/run/rig-gpu/ask/reserve.json');
const read = (path: string) => readFile(path, 'utf8').then((s) => JSON.parse(s) as Partial<Omit<GpuHold, 'run'>> & { pid?: number; run?: string }, () => null);

/** The rig follows a reservation within seconds, so what was asked for counts as what is. */
export async function readHold(now: number): Promise<GpuHold | null> {
	const [held, asked] = await Promise.all([read(heldFile()), read(askFile())]);
	if (held?.by === 'game') return { by: 'game', why: '', since: Number(held.since) || now, until: null };
	if (!asked || (!asked.pid && !(Number(asked.until) > now))) return null;
	return { by: 'reservation', why: String(asked.why || ''), since: Number(asked.since) || now, until: asked.pid || asked.run ? null : Number(asked.until), ...(asked.run ? { run: true } : {}) };
}

export async function reserveGpu(hours: number, why: string, now: number): Promise<void> {
	if (!(hours > 0)) throw new Error('For how long?');
	const ask = { until: now + Math.min(MAX_HOURS, hours) * 3_600_000, why: why.replace(/\s+/g, ' ').trim().slice(0, 80), since: now };
	const tmp = `${askFile()}.${randomUUID()}`;
	await writeFile(tmp, JSON.stringify(ask), { mode: 0o664 });
	await rename(tmp, askFile());
}

export const releaseGpu = () => rm(askFile(), { force: true });

/** How long each kind takes when there are no finished ones to go by. */
const GUESS_S: Record<string, number> = { transcribe: 60, lecture_notes: 12 * 60, note_photo: 10, ocr: 30, convert: 60, read_pages: 50 };

interface Row {
	id: string;
	op: string;
	filename: string;
	status: string;
	summary_json: string;
	claimed_at: number;
	batch: number;
}

export async function readQueue(db: Database, now: number): Promise<Omit<GpuState, 'hold'>> {
	const ops = Object.keys(GUESS_S);
	const marks = ops.map(() => '?').join(', ');
	const [open, done, ended] = await Promise.all([
		db
			.prepare(`SELECT id, op, filename, status, summary_json, claimed_at, batch FROM studio_jobs WHERE status IN ('queued', 'running') AND op IN (${marks}) ORDER BY status DESC, batch, created_at`)
			.bind(...ops)
			.all<Row>(),
		db
			.prepare(`SELECT op, (updated_at - claimed_at) / 1000.0 AS s FROM studio_jobs WHERE status = 'converted' AND claimed_at > 0 AND updated_at > claimed_at AND op IN (${marks}) ORDER BY updated_at DESC LIMIT 300`)
			.bind(...ops)
			.all<{ op: string; s: number }>(),
		db.prepare("SELECT op, COUNT(*) AS n FROM studio_jobs WHERE batch = 1 AND status IN ('converted', 'error') AND updated_at > ? GROUP BY op").bind(now - 86_400_000).all<{ op: string; n: number }>()
	]);
	const typical = (op: string) => {
		const took = done.results.filter((d) => d.op === op).slice(0, 25).map((d) => d.s).sort((a, b) => a - b);
		return took[took.length >> 1] ?? GUESS_S[op];
	};
	const jobs = open.results.map((r) => {
		const { progress_pct: pct = 0, progress_what: what = '' } = JSON.parse(r.summary_json || '{}') as { progress_pct?: number; progress_what?: string };
		const spent = r.status === 'running' ? Math.max(0, (now - r.claimed_at) / 1000) : 0;
		const usual = typical(r.op);
		// Its own pace once there's enough of it, what this kind usually takes before that.
		const left = pct >= 10 ? (spent * (100 - pct)) / pct : Math.max(usual - spent, usual / 10);
		return { status: r.status, job: { id: r.id, op: r.op, name: r.filename, pct, what, left_s: left, batch: !!r.batch } };
	});
	const of = (status: string) => jobs.filter((j) => j.status === status).map((j) => j.job);
	const batches = [...Map.groupBy(jobs.filter((j) => j.job.batch && j.job.op !== 'read_pages'), (j) => j.job.op)].map(([op, list]) => {
		const past = ended.results.find((e) => e.op === op)?.n ?? 0;
		return { op, done: past, total: past + list.length, left_s: list.reduce((s, j) => s + j.job.left_s, 0) };
	});
	return { running: of('running'), waiting: of('queued'), left_s: jobs.reduce((s, j) => s + j.job.left_s, 0), batches };
}
