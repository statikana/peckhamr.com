/** Work on the rig: jobs from Studio's page, their state and files, and the calls of the rig runner. */
import { isRunner, requireOwner } from '../../auth/auth.ts';
import { OWNER_USER_ID } from '../../auth/owner.ts';
import { KeyError } from '../keys.ts';
import { COSMO_KEY } from '../tree.ts';
import { nameByWords } from '../../inbox/recordings.ts';
import { noteJobDone } from '../../notes/jobs.ts';
import { keepPages } from '../../search/pages.ts';
import { isRunning, runnerAction as runnerCall } from '../../runner/api.ts';
import { cancelJob, cleanRunnerName, runnerOnline, storeOutput } from '../../runner/queue.ts';
import { env, services } from '../../platform/services.ts';
import { streamFile } from '../../platform/streamFile.ts';
import { pageJob } from '../../studio/api.ts';
import { queueJob } from '../../runner/jobs.ts';
import { cleanName, no, ok, refusals, type Action, type Call } from './call.ts';

/** What the jobs that anyone may ask about get: the job's id can't be guessed. */
type PublicCall = Pick<Call, 'db' | 'files' | 'now' | 'url' | 'request'>;

/** Is the rig taking Studio's jobs? Studio shows it. */
export const deviceStatus = async ({ db, now }: PublicCall) => ok({ now, rig: { online: await runnerOnline(db, 'studio', now) } });

export async function studioJob({ db, url }: PublicCall): Promise<Response> {
	const job = await db
		.prepare('SELECT id, filename, mime_type, output_filename, output_mime, status, summary_json, created_at, updated_at FROM studio_jobs WHERE id = ?')
		.bind((url.searchParams.get('id') || '').trim())
		.first();
	return job ? ok({ job }) : no('Studio job not found', 404);
}

export async function studioDownload({ db, files, url, request }: PublicCall): Promise<Response> {
	const id = (url.searchParams.get('id') || '').trim();
	const input = url.searchParams.get('part') === 'input';
	// What someone sent in: for the owner, and for the rig runner while it works on it.
	if (input && !((await isRunner(request)) && (await isRunning(db, id)))) {
		const guard = await requireOwner(request);
		if (!guard.ok) return guard.response;
	}
	const job = await db.prepare('SELECT filename, mime_type, input_r2_key, output_r2_key, output_filename, output_mime FROM studio_jobs WHERE id = ?').bind(id).first<Record<string, string>>();
	if (!job) return no('Studio job not found', 404);
	const [key, name, mime] = input
		? [job.input_r2_key, job.filename, job.mime_type]
		: [job.output_r2_key, job.output_filename || `converted_${job.filename}`, job.output_mime || 'application/octet-stream'];
	if (!key) return no('Studio output not ready', 404);
	return await streamFile(files, key, name, mime, request, url.searchParams.get('download') === '1');
}

/** A job from Studio's page: the file as the body, or a file in Cosmo by id, whatever its size. */
export const studioSubmit: Action = async ({ db, files, tree, ownerId, now, request }) => {
	const header = (name: string) => request.headers.get(name) || '';
	const name = cleanName(decodeURIComponent(header('x-filename') || `studio_${now}.bin`));
	const mime = header('content-type').toLowerCase().split(';')[0].trim() || 'application/octet-stream';
	let settings: Record<string, unknown>;
	try {
		settings = JSON.parse(decodeURIComponent(header('x-studio-options') || '{}'));
	} catch {
		return no('The settings didn’t arrive in one piece');
	}
	return refusals(async () => {
		const { op, options } = pageJob(mime, name, settings);
		const cosmoFileId = header('x-studio-file').trim() || undefined;
		let from: { path: string } | ArrayBuffer;
		if (cosmoFileId) {
			const file = await db.prepare('SELECT r2_key FROM drive_files WHERE id = ? AND owner_id = ? AND trashed_at = 0').bind(cosmoFileId, ownerId).first<{ r2_key: string }>();
			if (!file?.r2_key.startsWith(COSMO_KEY)) throw new KeyError('That file isn’t in Cosmo any more', 404);
			from = { path: tree.abs(file.r2_key.slice(COSMO_KEY.length)) };
		} else from = await request.arrayBuffer();
		const runnerSecret = env('RUNNER_SECRET') || env('RIG_RUNNER_SECRET');
		const id = await queueJob(db, files, { ownerId, key: null, op, name, mime, options, saveFolderId: null, runnerSecret, cosmoFileId }, from, now);
		return ok({ id, status: 'queued' });
	});
};

export const studioCancel: Action = async ({ db, now, body }) => ok({ cancelled: await cancelJob(db, String(body.id || ''), now) });

/** The rig runner's calls (runner_claim, runner_complete, ...). Null: not one of them. */
export function runnerAction({ db, files, tree, now, body }: Pick<Call, 'db' | 'files' | 'tree' | 'now' | 'body'>): Promise<Response | null> {
	// Finished class notes go on to the vault, pages that were read to the search index, and a capture gets its name.
	const done = async (id: string) => {
		const dbs = { site: db, index: services().index };
		await noteJobDone(dbs, files, id, Date.now()).catch((err) => console.error('note job', id, err));
		await keepPages(dbs, files, id).catch((err) => console.error('pages read', id, err));
		await nameByWords(db, tree, OWNER_USER_ID, Date.now(), id).catch((err) => console.error('naming', id, err));
	};
	return runnerCall(db, files, String(body.action || ''), body, now, async (id) => void (await done(id)));
}

/** PUT ?action=runner_output&id=&runner= : a job's result. */
export async function runnerOutput({ db, files, url, request }: PublicCall): Promise<Response> {
	try {
		const mime = (request.headers.get('content-type') || '').split(';')[0].trim();
		return ok(await storeOutput(db, files, String(url.searchParams.get('id') || ''), cleanRunnerName(url.searchParams.get('runner')), request.body ?? new ArrayBuffer(0), Number(request.headers.get('content-length') || 0), mime));
	} catch (err) {
		return no(err instanceof Error ? err.message : 'upload failed', 409);
	}
}
