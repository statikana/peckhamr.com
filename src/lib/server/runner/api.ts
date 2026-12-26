/**
 * The rig runner's calls through POST /cosmo/api (the protocol is in runner/queue.ts). Its token can
 * make these, send a result (PUT runner_output) and fetch what a running job works on: see isRunner
 * in auth.ts. Nothing here may read or change anything but jobs.
 */
import { jsonResponse } from '../platform/http.ts';
import { claimJob, cleanRunnerName, completeJob, failJob, releaseJob, reportProgress } from './queue.ts';
import { batchMay } from './runs.ts';

const refused = (err: unknown, or: string) => jsonResponse({ ok: false, error: err instanceof Error ? err.message : or }, 409);

/** A signed job a runner has claimed. */
export async function isRunning(db: Database, id: string): Promise<boolean> {
	return !!(await db.prepare("SELECT 1 AS x FROM studio_jobs WHERE id = ? AND status = 'running' AND ticket <> ''").bind(id).first());
}

/** Answers a runner's call, or null if `action` isn't one. */
export async function runnerAction(
	db: Database,
	bucket: FileStore | undefined,
	action: string,
	body: Record<string, unknown>,
	now: number,
	/** Told when a job is over, either way. */
	done: (id: string) => Promise<void> = async () => {}
): Promise<Response | null> {
	const id = String(body.id || '');
	const runner = cleanRunnerName(body.runner);
	switch (action) {
		case 'runner_claim': {
			const types = Array.isArray(body.types) ? body.types.map((t: unknown) => String(t)) : [];
			const claimed = await claimJob(db, runner, types, now, await batchMay(now));
			if (!claimed) return jsonResponse({ ok: true, job: null });
			return jsonResponse({ ok: true, ...claimed, input_url: `/cosmo/api?action=studio_download&id=${encodeURIComponent(claimed.job.id)}&part=input` });
		}
		case 'runner_progress':
			return jsonResponse({ ok: true, wanted: await reportProgress(db, id, runner, Number(body.pct), String(body.what || ''), now) });
		case 'runner_release':
			try {
				await releaseJob(db, id, runner, now);
				return jsonResponse({ ok: true });
			} catch (err) {
				return refused(err, 'release failed');
			}
		case 'runner_complete':
			if (!bucket) return jsonResponse({ ok: false, error: 'DRIVE_BUCKET binding not available' }, 500);
			try {
				const summary = body.summary && typeof body.summary === 'object' ? (body.summary as Record<string, unknown>) : {};
				const output = { name: String(body.output_name || 'output'), mime: String(body.output_mime || 'application/octet-stream') };
				const saved = await completeJob(db, bucket, id, runner, output, summary, now);
				await done(id);
				return jsonResponse({ ok: true, saved_file_id: saved?.savedFileId || '', save_error: saved?.error || '' });
			} catch (err) {
				return refused(err, 'complete failed');
			}
		case 'runner_fail':
			try {
				await failJob(db, id, runner, String(body.error || 'failed'), String(body.log || ''), now);
				await done(id);
				return jsonResponse({ ok: true });
			} catch (err) {
				return refused(err, 'fail failed');
			}
		default:
			return null;
	}
}
