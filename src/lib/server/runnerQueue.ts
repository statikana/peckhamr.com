/**
 * The site's half of the rig runner protocol (runner: ~/statikana/rig-runner). The runner signs
 * in with the owner's API token and calls, through POST /cosmo/api:
 *   runner_claim    {runner, types:[...]}           -> the oldest queued job it can run, or null
 *   runner_output   PUT ?action=runner_output&id=&runner=   the output file as the raw body
 *   runner_complete {id, runner, output_name, output_mime, summary}
 *   runner_fail     {id, runner, error, log}
 * The output goes up as raw bytes with a real Content-Type (not multipart): scripts send no Origin
 * header, and SvelteKit's CSRF check rejects form-type bodies without one.
 * A claim is one conditional UPDATE, so a job runs once even with several runners. A job left
 * 'running' past its time limit plus a grace period goes back to the queue, up to MAX_ATTEMPTS.
 */
import { RUNNER_TYPES, type Ticket } from './runnerTicket.ts';
import { saveJobResult, type JobRow } from './studioApi.ts';

export const MAX_ATTEMPTS = 3;
export const CLAIM_GRACE_MS = 2 * 60 * 1000;
const RUNNER_SEEN_WRITE_MS = 20_000;
const LOG_KEEP = 20_000;

export function cleanRunnerName(raw: unknown): string {
	return String(raw || '').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 40) || 'runner';
}

/** Jobs stuck in 'running' (runner crashed or lost the network) go back to the queue, or fail. */
export async function requeueStale(db: D1Database, now: number): Promise<number> {
	let changed = 0;
	for (const [type, limits] of Object.entries(RUNNER_TYPES)) {
		const cutoff = now - limits.max_seconds * 1000 - CLAIM_GRACE_MS;
		const back = await db
			.prepare(
				`UPDATE studio_jobs SET status = 'queued', claimed_by = '', claimed_at = 0, updated_at = ?
				 WHERE status = 'running' AND op = ? AND claimed_at < ? AND attempts < ?`
			)
			.bind(now, type, cutoff, MAX_ATTEMPTS)
			.run();
		const dead = await db
			.prepare(
				`UPDATE studio_jobs SET status = 'error', summary_json = ?, updated_at = ?
				 WHERE status = 'running' AND op = ? AND claimed_at < ? AND attempts >= ?`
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

export async function claimJob(db: D1Database, runner: string, types: string[], now: number): Promise<Claimed | null> {
	const known = types.filter((t) => t in RUNNER_TYPES);
	if (!known.length) return null;
	await requeueStale(db, now);
	// The runner asks every ~9 s; runnerOnline() allows 60 s, so a write every 20 s is enough.
	// The WHERE makes the upsert a no-op (no row written) when the last check-in is recent.
	await db
		.prepare(
			`INSERT INTO device_state (key, value, updated_at) VALUES ('runner_last_seen', ?, ?)
			 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
			 WHERE device_state.updated_at < ? OR device_state.value NOT LIKE ?`
		)
		.bind(`${runner}@${now}`, now, now - RUNNER_SEEN_WRITE_MS, `${runner}@%`)
		.run();
	const placeholders = known.map(() => '?').join(', ');
	const candidates = await db
		.prepare(
			`SELECT id FROM studio_jobs WHERE status = 'queued' AND ticket <> '' AND op IN (${placeholders})
			 ORDER BY created_at ASC LIMIT 5`
		)
		.bind(...known)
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
		return { job: { id: job.id, op: job.op, filename: job.filename, mime_type: job.mime_type }, ticket: JSON.parse(job.ticket) as Ticket };
	}
	return null;
}

async function claimedJob(db: D1Database, id: string, runner: string) {
	const job = await db
		.prepare("SELECT * FROM studio_jobs WHERE id = ? AND status = 'running' AND claimed_by = ?")
		.bind(id, runner)
		.first<JobRow>();
	if (!job) throw new Error('Job is not running on this runner');
	return job;
}

const outKeyOf = (id: string) => `studio-jobs/${id}/out`;

/** Step 1: the runner uploads the output file. Replaces any earlier upload for the job. */
export async function storeOutput(db: D1Database, bucket: R2Bucket, id: string, runner: string, bytes: ArrayBuffer, mime: string) {
	const job = await claimedJob(db, id, runner);
	const limits = RUNNER_TYPES[job.op];
	if (!bytes.byteLength) throw new Error('Output is empty');
	if (limits && bytes.byteLength > limits.max_output_bytes) throw new Error('Output is over the job type’s size limit');
	await bucket.put(outKeyOf(id), bytes, { httpMetadata: { contentType: mime || 'application/octet-stream' } });
	return { bytes: bytes.byteLength };
}

/** Step 2: the runner finishes the job; the uploaded output is attached and saved if asked. */
export async function completeJob(
	db: D1Database,
	bucket: R2Bucket,
	id: string,
	runner: string,
	output: { name: string; mime: string },
	summary: Record<string, unknown>,
	now: number
) {
	await claimedJob(db, id, runner);
	const outKey = outKeyOf(id);
	const obj = await bucket.get(outKey);
	if (!obj) throw new Error('Upload the output first (runner_output)');
	const bytes = await obj.arrayBuffer();
	const meta = { ...summary, log: String(summary.log || '').slice(-LOG_KEEP), output_size_bytes: bytes.byteLength, runner };
	await db
		.prepare(
			`UPDATE studio_jobs SET output_r2_key = ?, output_filename = ?, output_mime = ?, status = 'converted', summary_json = ?, updated_at = ?
			 WHERE id = ?`
		)
		.bind(outKey, output.name.slice(0, 180), output.mime || 'application/octet-stream', JSON.stringify(meta), now, id)
		.run();
	return saveJobResult(db, bucket, id, { bytes, name: output.name, mime: output.mime }, now);
}

export async function failJob(db: D1Database, id: string, runner: string, error: string, log: string, now: number) {
	await claimedJob(db, id, runner);
	await db
		.prepare("UPDATE studio_jobs SET status = 'error', summary_json = ?, updated_at = ? WHERE id = ?")
		.bind(JSON.stringify({ error: error.slice(0, 500), log: log.slice(-LOG_KEEP), runner }), now, id)
		.run();
}
