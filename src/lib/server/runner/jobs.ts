/**
 * A job for the rig: putting it in the queue (studio_jobs), signed, and what happens with its result.
 * Studio, the class notes and search all send theirs through here. queue.ts is how the rig's runner
 * takes them.
 */
import { readFile } from 'node:fs/promises';
import { KeyError, type KeyRow } from '../cosmo/keys.ts';
import { addFile, keepFileText, newContents, newFileId, newKey } from '../cosmo/rows.ts';
import { randomHex } from '../platform/crypto.ts';
import { notifyUpload } from '../platform/webPush.ts';
import { RUNNER_TYPES, TICKET_TTL_MS, TICKET_VERSION, sha256Hex, sha256Stream, signTicket } from './ticket.ts';

export const JOB_RETENTION_MS = 7 * 24 * 3600 * 1000;

/** What the rig can be asked to do: Studio's jobs, class notes (notes/jobs.ts), and reading pages for search (search/pages.ts). */
export type JobOp = 'convert' | 'transcribe' | 'ocr' | 'tex' | 'note_photo' | 'lecture_notes' | 'read_pages';

export interface QueueInput {
	ownerId: string;
	key: KeyRow | null;
	op: JobOp;
	name: string;
	mime: string;
	options: Record<string, unknown>;
	/** null = don't save; '' = My Drive. */
	saveFolderId: string | null;
	/** The file in Cosmo this is about: what the rig reads in it becomes its search text. */
	cosmoFileId?: string;
	/** Signs the job for the rig runner. */
	runnerSecret?: string;
	/** Part of a batch: waits behind every job that isn't (claimJob). */
	batch?: boolean;
}

/** What to work on: bytes from the request, or a file already on the rig (in Cosmo's folder). */
export type JobInput = ArrayBuffer | { path: string };

export async function queueJob(db: Database, bucket: FileStore, input: QueueInput, from: JobInput, now: number) {
	const id = `sjob_${now.toString(36)}_${randomHex(8)}`;
	const r2Key = `studio-jobs/${id}/in`;
	if (!input.runnerSecret) throw new KeyError('The rig isn’t set up for this yet', 503);
	// Always a copy, so the job doesn't notice if the original changes and cleaning up can't touch it.
	if (from instanceof ArrayBuffer) await bucket.put(r2Key, from);
	else await bucket.putFile(r2Key, from.path);
	const sum = from instanceof ArrayBuffer ? { sha256: await sha256Hex(from), bytes: from.byteLength } : await sha256Stream((await bucket.get(r2Key))!.body);
	const ref = input.key ? (await sha256Hex(new TextEncoder().encode(input.key.token).buffer as ArrayBuffer)).slice(0, 8) : 'owner';
	const signed = await signTicket(
		{
			v: TICKET_VERSION,
			job: id,
			type: input.op,
			input: { r2_key: r2Key, ...sum, name: input.name },
			// Tickets hold whole numbers only, and Studio's settings don't, so they go in as text.
			options: input.op === 'tex' ? (input.options as Record<string, string>) : { studio: JSON.stringify(input.options) },
			limits: { ...RUNNER_TYPES[input.op], gpu: RUNNER_TYPES[input.op].gpu && (input.op === 'transcribe' || input.op === 'lecture_notes' || !!input.options.burn_subtitles) },
			caller: { kind: input.key ? 'key' : 'owner', ref },
			issued_at: now,
			expires_at: now + TICKET_TTL_MS
		},
		input.runnerSecret
	);
	const ticket = JSON.stringify(signed);
	await db
		.prepare(
			`INSERT INTO studio_jobs
			 (id, filename, mime_type, options_json, input_r2_key, status, created_at, updated_at, owner_id, key_token, op, save_folder_id, ticket, batch)
			 VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.bind(id, input.name, input.mime, JSON.stringify({ ...input.options, ...(input.cosmoFileId ? { cosmo_file: input.cosmoFileId } : {}) }), r2Key, now, now, input.ownerId, input.key?.token || '', input.op, input.saveFolderId, ticket, input.batch ? 1 : 0)
		.run();
	return id;
}

export interface JobRow {
	id: string;
	filename: string;
	mime_type: string;
	options_json: string;
	input_r2_key: string;
	output_r2_key: string;
	output_filename: string;
	output_mime: string;
	status: string;
	summary_json: string;
	created_at: number;
	updated_at: number;
	owner_id: string;
	key_token: string;
	op: string;
	save_folder_id: string | null;
	saved_file_id: string;
	save_error: string;
	/** 1: part of a batch, behind every job that isn't. */
	batch: number;
}

export function summaryOf(job: Pick<JobRow, 'summary_json'>): Record<string, any> {
	try {
		return JSON.parse(job.summary_json || '{}');
	} catch {
		return {};
	}
}

function stemOf(name: string): string {
	return (name || 'result').replace(/\.[^./]+$/, '') || 'result';
}

/**
 * Called when a job's output is in: saves it into Drive if the job asked to. For
 * transcribe and OCR the saved file is the text (.txt); for convert, the converted file.
 * A key job saves only while the key still exists, is open, may add files and has a slot left.
 */
export async function saveJobResult(
	db: Database,
	bucket: FileStore,
	jobId: string,
	output: { key: string; size: number; name: string; mime: string },
	now: number
): Promise<{ savedFileId: string; error: string } | null> {
	const job = await db.prepare('SELECT * FROM studio_jobs WHERE id = ?').bind(jobId).first<JobRow>();
	if (!job || job.save_folder_id === null || job.saved_file_id) return null;
	const fail = async (error: string) => {
		await db.prepare('UPDATE studio_jobs SET save_error = ? WHERE id = ?').bind(error, jobId).run();
		return { savedFileId: '', error };
	};

	const meta = summaryOf(job);
	const asText = job.op === 'transcribe' || job.op === 'ocr';
	const text = asText ? String(meta.transcript || '') : '';
	const data = asText && text ? new TextEncoder().encode(text) : null;
	const name = asText && text ? `${stemOf(job.filename)}.${job.op === 'ocr' ? 'md' : 'txt'}` : output.name || `converted_${job.filename}`;
	const mime = asText && text ? (job.op === 'ocr' ? 'text/markdown' : 'text/plain') : output.mime || 'application/octet-stream';
	const size = data ? data.byteLength : output.size;
	let folderId = job.save_folder_id;
	let ownerId = job.owner_id;
	let key: KeyRow | null = null;

	if (job.key_token) {
		key = await db.prepare('SELECT * FROM drive_keys WHERE token = ?').bind(job.key_token).first<KeyRow>();
		if (!key) return fail('The link was revoked before the result was ready');
		ownerId = key.owner_id;
		if (!key.can_add || (key.expires_at > 0 && key.expires_at <= now)) return fail('The link can no longer add files');
		if (size > key.max_file_bytes) return fail('The result is bigger than the link allows');
		const slot = await db
			.prepare('UPDATE drive_keys SET files_used = files_used + 1 WHERE token = ? AND (max_files = 0 OR files_used < max_files)')
			.bind(key.token)
			.run();
		if (!slot.meta.changes) return fail('The link has no files left');
		folderId = key.target_id;
	}
	if (!ownerId) return fail('Unknown owner');
	if (folderId) {
		const f = await db.prepare('SELECT id FROM drive_folders WHERE id = ? AND owner_id = ? AND trashed_at = 0').bind(folderId, ownerId).first();
		if (!f) folderId = '';
	}

	// A document's PDF lies next to it, and building again brings it up to date.
	const beside = job.op === 'tex' && !key && (JSON.parse(job.options_json || '{}') as { cosmo_file?: string }).cosmo_file;
	const old = beside ? await db.prepare("SELECT id, r2_key FROM drive_files WHERE owner_id = ? AND folder_id = ? AND name = ? AND trashed_at = 0 AND r2_key LIKE 'cosmo:%'").bind(ownerId, folderId || '', name).first<{ id: string; r2_key: string }>() : null;
	if (old) {
		await bucket.put(old.r2_key, await readFile(bucket.pathOf(output.key)));
		await db.batch([
			...newContents(db, old.id, { size }, now),
			db.prepare('UPDATE studio_jobs SET saved_file_id = ?, save_error = ? WHERE id = ?').bind(old.id, '', jobId)
		]);
		return { savedFileId: old.id, error: '' };
	}

	const fileId = newFileId(now);
	const r2Key = newKey(ownerId, fileId);
	if (data) await bucket.put(r2Key, data);
	else await bucket.putFile(r2Key, bucket.pathOf(output.key));
	const via = key ? ` via link${key.label ? ` "${key.label}"` : ''}` : '';
	await db.batch([
		addFile(db, { id: fileId, folderId: folderId || '', ownerId, name: name.slice(0, 180), mime, size, key: r2Key, description: `Made in Studio from ${job.filename}${via}`, from: 'studio-api' }, now),
		db.prepare('UPDATE studio_jobs SET saved_file_id = ?, save_error = ? WHERE id = ?').bind(fileId, '', jobId),
		...(key
			? [
					db.prepare("INSERT OR REPLACE INTO drive_upload_files (file_id, token, edit_key_hash, created_at) VALUES (?, ?, '', ?)").bind(fileId, key.token, now),
					db.prepare('UPDATE drive_keys SET bytes_uploaded = bytes_uploaded + ? WHERE token = ?').bind(size, key.token)
				]
			: [])
	]);
	if (key) await notifyUpload(db, fileId).catch(() => {});
	return { savedFileId: fileId, error: '' };
}

/**
 * Words read out of a file that's in Cosmo make it searchable: a transcription, OCR, or the transcript
 * a lecture's notes were made from (so the recording isn't transcribed a second time for search).
 */
export async function keepText(db: Database, jobId: string, now: number): Promise<void> {
	const job = await db.prepare('SELECT * FROM studio_jobs WHERE id = ?').bind(jobId).first<JobRow>();
	const fileId = job && (JSON.parse(job.options_json || '{}') as { cosmo_file?: string }).cosmo_file;
	if (!fileId || !['transcribe', 'ocr', 'lecture_notes'].includes(job.op)) return;
	const { transcript, srt } = summaryOf(job) as { transcript?: string; srt?: string };
	const text = String(transcript || '').slice(0, 400_000);
	const cues = srt ? JSON.stringify(cuesOf(srt)) : '';
	await keepFileText(db, { id: fileId, ownerId: job.owner_id, source: text.trim() ? (job.op === 'ocr' ? 'ocr' : 'transcript') : 'none', text, cues }, now).run();
}

/** Nightly: delete Studio job files and rows older than JOB_RETENTION_MS. */
export async function purgeOldJobs(db: Database, bucket: { delete(keys: string | string[]): Promise<void> }, now: number): Promise<number> {
	const old = await db
		// Only finished ones: a job can wait longer than this behind a big batch.
		.prepare("SELECT id, input_r2_key, output_r2_key FROM studio_jobs WHERE created_at < ? AND status NOT IN ('queued', 'running') LIMIT 500")
		.bind(now - JOB_RETENTION_MS)
		.all<{ id: string; input_r2_key: string; output_r2_key: string }>();
	const rows = old.results || [];
	if (!rows.length) return 0;
	const keys = rows.flatMap((r) => [r.input_r2_key, r.output_r2_key]).filter(Boolean);
	if (keys.length) await bucket.delete(keys);
	await db.batch(rows.map((r) => db.prepare('DELETE FROM studio_jobs WHERE id = ?').bind(r.id)));
	return rows.length;
}

/** The lines of an SRT file with the second each starts at. */
export function cuesOf(srt: string): Array<[number, string]> {
	return srt.split(/\n\s*\n/).flatMap((block) => {
		const m = /(\d+):(\d\d):(\d\d)[,.]\d+ --> [^\n]*\n([\s\S]+)/.exec(block);
		return m ? [[Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]), m[4].replace(/\s+/g, ' ').trim()] as [number, string]] : [];
	});
}
