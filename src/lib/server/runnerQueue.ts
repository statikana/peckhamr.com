/**
 * The site's half of the rig runner protocol (runner: ~/statikana/rig-runner). The runner signs
 * in with the owner's API token and calls, through POST /cosmo/api:
 *   runner_claim    {runner, types:[...]}           -> the oldest queued job it can run, or null
 *   runner_complete multipart {job_id, runner, file, summary_json}
 *   runner_fail     {id, runner, error, log}
 * A claim is one conditional UPDATE, so a job runs once even with several runners. A job left
 * 'running' past its time limit plus a grace period goes back to the queue, up to MAX_ATTEMPTS.
 */
import { RUNNER_TYPES, type Ticket } from './runnerTicket.ts';
import { saveJobResult, type JobRow } from './studioApi.ts';

export const MAX_ATTEMPTS = 3;
export const CLAIM_GRACE_MS = 2 * 60 * 1000;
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
	await db
		.prepare("INSERT INTO device_state (key, value, updated_at) VALUES ('runner_last_seen', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
		.bind(`${runner}@${now}`, now)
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

export async function completeJob(
	db: D1Database,
	bucket: R2Bucket,
	id: string,
	runner: string,
	output: { bytes: ArrayBuffer; name: string; mime: string },
	summary: Record<string, unknown>,
	now: number
) {
	const job = await claimedJob(db, id, runner);
	const limits = RUNNER_TYPES[job.op];
	if (limits && output.bytes.byteLength > limits.max_output_bytes) throw new Error('Output is over the job type’s size limit');
	const outKey = `studio-jobs/${id}/out`;
	await bucket.put(outKey, output.bytes, { httpMetadata: { contentType: output.mime || 'application/octet-stream' } });
	const meta = { ...summary, log: String(summary.log || '').slice(-LOG_KEEP), output_size_bytes: output.bytes.byteLength, runner };
	await db
		.prepare(
			`UPDATE studio_jobs SET output_r2_key = ?, output_filename = ?, output_mime = ?, status = 'converted', summary_json = ?, updated_at = ?
			 WHERE id = ?`
		)
		.bind(outKey, output.name.slice(0, 180), output.mime || 'application/octet-stream', JSON.stringify(meta), now, id)
		.run();
	return saveJobResult(db, bucket, id, output, now);
}

export async function failJob(db: D1Database, id: string, runner: string, error: string, log: string, now: number) {
	await claimedJob(db, id, runner);
	await db
		.prepare("UPDATE studio_jobs SET status = 'error', summary_json = ?, updated_at = ? WHERE id = ?")
		.bind(JSON.stringify({ error: error.slice(0, 500), log: log.slice(-LOG_KEEP), runner }), now, id)
		.run();
}
