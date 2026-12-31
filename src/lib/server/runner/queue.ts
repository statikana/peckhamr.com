/**
 * The site's half of the rig runner protocol (runner: ~/statikana/rig-runner). The runner signs
 * in with a token that can only make these calls (runner/api.ts, isRunner in auth.ts). It calls, through POST /cosmo/api:
 *   runner_claim    {runner, types:[...]}           -> the oldest queued job it can run, or null
 *   runner_output   PUT ?action=runner_output&id=&runner=   the output file as the raw body
 *   runner_complete {id, runner, output_name, output_mime, summary}
 *   runner_fail     {id, runner, error, log}
 *   runner_progress {id, runner, pct, what}         -> {wanted}: false once the job was cancelled
 *   runner_release  {id, runner}                    the GPU was needed (a game, a reservation): back in the queue
 * The output goes up as raw bytes with a real Content-Type (not multipart): scripts send no Origin
 * header, and SvelteKit's CSRF check rejects form-type bodies without one.
 * A claim is one conditional UPDATE, so a job runs once even with several runners. A job left
 * 'running' past its time limit plus a grace period goes back to the queue, up to MAX_ATTEMPTS.
 * Studio's jobs report progress every few seconds, so for them a few silent minutes are enough.
 */
import { RUNNER_TYPES, signTicket, TICKET_TTL_MS, type Ticket } from './ticket.ts';
import { env } from '../platform/services.ts';
import { keepText, saveJobResult, type JobRow } from './jobs.ts';

export const MAX_ATTEMPTS = 3;
export const CLAIM_GRACE_MS = 2 * 60 * 1000;
const RUNNER_SEEN_WRITE_MS = 20_000;
/** A job that reports progress but has been silent this long has lost its runner. */
export const SILENT_MS = 4 * 60 * 1000;
const LOG_KEEP = 20_000;

export function cleanRunnerName(raw: unknown): string {
	return String(raw || '').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 40) || 'runner';
}

/** Jobs stuck in 'running' (runner crashed or lost the network) go back to the queue, or fail. */
export async function requeueStale(db: Database, now: number): Promise<number> {
	let changed = 0;
	for (const [type, limits] of Object.entries(RUNNER_TYPES)) {
		// Reports move updated_at; TeX jobs are too short to send any.
		const reports = type !== 'tex';
		const cutoff = reports ? now - SILENT_MS : now - limits.max_seconds * 1000 - CLAIM_GRACE_MS;
		const since = reports ? 'updated_at' : 'claimed_at';
		const back = await db
			.prepare(
				`UPDATE studio_jobs SET status = 'queued', claimed_by = '', claimed_at = 0, updated_at = ?
				 WHERE status = 'running' AND op = ? AND ${since} < ? AND attempts < ?`
			)
			.bind(now, type, cutoff, MAX_ATTEMPTS)
			.run();
		const dead = await db
			.prepare(
				`UPDATE studio_jobs SET status = 'error', summary_json = ?, updated_at = ?
				 WHERE status = 'running' AND op = ? AND ${since} < ? AND attempts >= ?`
			)
			.bind(JSON.stringify({ error: 'The runner did not finish this job' }), now, type, cutoff, MAX_ATTEMPTS)
			.run();
		changed += (back.meta.changes ?? 0) + (dead.meta.changes ?? 0);
	}
	return changed;
}

export interface Claimed {
	job: { id: string; op: string; filename: string; mime_type: string };
	ticket: Ticket;
}

/** The runner does TeX and Studio's jobs side by side, and each lane says for itself that it's there. */
type Lane = 'tex' | 'studio';
const laneOf = (type: string): Lane => (type === 'tex' ? 'tex' : 'studio');
const SEEN_KEY: Record<Lane, string> = { tex: 'runner_last_seen', studio: 'runner_studio_seen' };

async function seen(db: Database, runner: string, lane: Lane, now: number) {
	// The runner asks every few seconds; runnerOnline() allows 60 s, so a write every 20 s is enough.
	// The WHERE makes the upsert a no-op (no row written) when the last check-in is recent.
	await db
		.prepare(
			`INSERT INTO device_state (key, value, updated_at) VALUES (?, ?, ?)
			 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
			 WHERE device_state.updated_at < ? OR device_state.value NOT LIKE ?`
		)
		.bind(SEEN_KEY[lane], `${runner}@${now}`, now, now - RUNNER_SEEN_WRITE_MS, `${runner}@%`)
		.run();
}

export async function runnerOnline(db: Database, lane: Lane, now: number): Promise<boolean> {
	const row = await db.prepare('SELECT updated_at FROM device_state WHERE key = ?').bind(SEEN_KEY[lane]).first<{ updated_at: number }>();
	return now - Number(row?.updated_at || 0) < 60_000;
}

/** A running job's news. False: it was cancelled, or another runner has it now. */
export async function reportProgress(db: Database, id: string, runner: string, pct: number, what: string, now: number): Promise<boolean> {
	const summary = JSON.stringify({ progress_pct: Math.max(0, Math.min(99, Math.round(pct) || 0)), progress_what: what.slice(0, 120) });
	const res = await db
		.prepare("UPDATE studio_jobs SET summary_json = ?, updated_at = ? WHERE id = ? AND status = 'running' AND claimed_by = ?")
		.bind(summary, now, id, runner)
		.run();
	const job = await db.prepare('SELECT op FROM studio_jobs WHERE id = ?').bind(id).first<{ op: string }>();
	if (job) await seen(db, runner, laneOf(job.op), now);
	return !!res.meta.changes;
}

/** Stop a job, waiting or running. The runner hears of it at its next report. */
export async function cancelJob(db: Database, id: string, now: number): Promise<boolean> {
	const res = await db
		.prepare("UPDATE studio_jobs SET status = 'error', summary_json = ?, updated_at = ? WHERE id = ? AND status IN ('queued', 'running')")
		.bind(JSON.stringify({ error: 'Cancelled' }), now, id)
		.run();
	return !!res.meta.changes;
}

/**
 * A ticket about to run out is signed again as the job is claimed: a job that waited its turn
 * behind a long batch is still one the site asked for. Same job, same limits, new dates.
 */
async function freshTicket(db: Database, id: string, ticket: Ticket, now: number): Promise<Ticket> {
	const secret = env('RIG_RUNNER_SECRET');
	if (!secret || ticket.expires_at - now > 3600_000) return ticket;
	const { sig: _old, ...payload } = ticket;
	const fresh = await signTicket({ ...payload, issued_at: now, expires_at: now + TICKET_TTL_MS }, secret);
	await db.prepare('UPDATE studio_jobs SET ticket = ? WHERE id = ?').bind(JSON.stringify(fresh), id).run();
	return fresh;
}

/** `batch`: whether those may start now, or wait for a long run (runs.ts). */
export async function claimJob(db: Database, runner: string, types: string[], now: number, batch = true): Promise<Claimed | null> {
	const known = types.filter((t) => t in RUNNER_TYPES);
	if (!known.length) return null;
	await requeueStale(db, now);
	await seen(db, runner, laneOf(known[0]), now);
	const placeholders = known.map(() => '?').join(', ');
	const candidates = await db
		.prepare(
			`SELECT id FROM studio_jobs WHERE status = 'queued' AND ticket <> '' AND op IN (${placeholders}) AND (batch = 0 OR ?)
			 ORDER BY batch ASC, created_at ASC LIMIT 5`
		)
		.bind(...known, batch ? 1 : 0)
		.all<{ id: string }>();
	for (const c of candidates.results || []) {
		const won = await db
			.prepare(
				`UPDATE studio_jobs SET status = 'running', claimed_by = ?, claimed_at = ?, attempts = attempts + 1, updated_at = ?
				 WHERE id = ? AND status = 'queued'`
			)
			.bind(runner, now, now, c.id)
			.run();
		if (!won.meta.changes) continue; // another runner took it
		const job = await db.prepare('SELECT * FROM studio_jobs WHERE id = ?').bind(c.id).first<JobRow & { ticket: string }>();
		if (!job) continue;
		return { job: { id: job.id, op: job.op, filename: job.filename, mime_type: job.mime_type }, ticket: await freshTicket(db, job.id, JSON.parse(job.ticket) as Ticket, now) };
	}
	return null;
}

async function claimedJob(db: Database, id: string, runner: string) {
	const job = await db
		.prepare("SELECT * FROM studio_jobs WHERE id = ? AND status = 'running' AND claimed_by = ?")
		.bind(id, runner)
		.first<JobRow>();
	if (!job) throw new Error('Job is not running on this runner');
	return job;
}

const outKeyOf = (id: string) => `studio-jobs/${id}/out`;

/** Step 1: the runner uploads the output file. Replaces any earlier upload for the job. */
export async function storeOutput(db: Database, bucket: FileStore, id: string, runner: string, body: ReadableStream | ArrayBuffer, size: number, mime: string) {
	const job = await claimedJob(db, id, runner);
	const limits = RUNNER_TYPES[job.op];
	if (!(size > 0)) throw new Error('Output is empty');
	if (limits && size > limits.max_output_bytes) throw new Error('Output is over the job type’s size limit');
	const stored = await bucket.put(outKeyOf(id), body);
	if (stored.size !== size) {
		await bucket.delete(outKeyOf(id));
		throw new Error('The upload stopped partway');
	}
	return { bytes: stored.size };
}

/** Step 2: the runner finishes the job; the uploaded output is attached and saved if asked. */
export async function completeJob(
	db: Database,
	bucket: FileStore,
	id: string,
	runner: string,
	output: { name: string; mime: string },
	summary: Record<string, unknown>,
	now: number
) {
	await claimedJob(db, id, runner);
	const outKey = outKeyOf(id);
	const obj = await bucket.head(outKey);
	if (!obj) throw new Error('Upload the output first (runner_output)');
	const meta = { ...summary, log: String(summary.log || '').slice(-LOG_KEEP), output_size_bytes: obj.size, runner };
	await db
		.prepare(
			`UPDATE studio_jobs SET output_r2_key = ?, output_filename = ?, output_mime = ?, status = 'converted', summary_json = ?, updated_at = ?
			 WHERE id = ?`
		)
		.bind(outKey, output.name.slice(0, 180), output.mime || 'application/octet-stream', JSON.stringify(meta), now, id)
		.run();
	await keepText(db, id, now);
	return saveJobResult(db, bucket, id, { key: outKey, size: obj.size, name: output.name, mime: output.mime }, now);
}

/** Put down unfinished, through no fault of its own: first in line again, and the try doesn't count. */
export async function releaseJob(db: Database, id: string, runner: string, now: number) {
	await claimedJob(db, id, runner);
	await db
		.prepare("UPDATE studio_jobs SET status = 'queued', claimed_by = '', claimed_at = 0, attempts = MAX(0, attempts - 1), summary_json = '{}', updated_at = ? WHERE id = ?")
		.bind(now, id)
		.run();
}

/** A failed one back in line because someone asked for it, as if it had never run. */
export async function retryJob(db: Database, id: string, now: number): Promise<boolean> {
	const res = await db.prepare("UPDATE studio_jobs SET status = 'queued', claimed_by = '', claimed_at = 0, attempts = 0, summary_json = '{}', updated_at = ? WHERE id = ? AND status = 'error'").bind(now, id).run();
	return !!res.meta.changes;
}

/** Every job of a batch that hasn't started. */
export async function cancelBatch(db: Database, now: number): Promise<number> {
	const res = await db.prepare("UPDATE studio_jobs SET status = 'error', summary_json = ?, updated_at = ? WHERE status = 'queued' AND batch = 1").bind(JSON.stringify({ error: 'Cancelled' }), now).run();
	return res.meta.changes ?? 0;
}

export async function failJob(db: Database, id: string, runner: string, error: string, log: string, now: number) {
	await claimedJob(db, id, runner);
	await db
		.prepare("UPDATE studio_jobs SET status = 'error', summary_json = ?, updated_at = ? WHERE id = ?")
		.bind(JSON.stringify({ error: error.slice(0, 500), log: log.slice(-LOG_KEEP), runner }), now, id)
		.run();
}
