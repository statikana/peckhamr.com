/**
 * Studio API (/studio/api): convert, transcribe or OCR a file, or compile TeX, through the
 * studio_jobs queue. Jobs are signed for the rig runner (~/statikana/rig-runner), which runs each
 * in a sandbox on the rig.
 *
 * Callers: the owner (session or an API token: Authorization: Bearer pk_…), or anyone holding an
 * access key with the convert permission (?key=<token>), up to the key's per-file size cap.
 * With save=1 the result also lands in Drive: the owner picks a folder; a key saves into its own
 * folder, and only if it may add files there (it then counts as a file added with the key).
 */
import { readFile } from 'node:fs/promises';
import { cuesOf } from '../search/extract.ts';
import { randomHex } from '../platform/crypto.ts';
import { KeyError, MB, type KeyRow } from '../cosmo/keys.ts';
import { RUNNER_TYPES, TICKET_TTL_MS, TICKET_VERSION, sha256Hex, sha256Stream, signTicket } from '../runner/ticket.ts';
import { notifyUpload } from '../platform/webPush.ts';

export type StudioOp = 'convert' | 'transcribe' | 'ocr' | 'tex';
/** What the rig can be asked to do: Studio's jobs, class notes (notes/jobs.ts), and reading pages for search (search/pages.ts). */
export type JobOp = StudioOp | 'note_photo' | 'lecture_notes' | 'read_pages';
export const STUDIO_OPS: readonly StudioOp[] = ['convert', 'transcribe', 'ocr', 'tex'];
/** Ops that need a link's Studio permission; 'tex' has its own. */
export const MEDIA_OPS: readonly StudioOp[] = ['convert', 'transcribe', 'ocr'];
export const TEX_ENGINES = ['pdflatex', 'xelatex', 'lualatex'] as const;
/** TeX sources are small; a .zip project with images stays well under this. */
export const TEX_MAX_BYTES = 50 * MB;
/** Cloudflare (in front of the rig) caps a request body at 100 MB; owner uploads go in one request. */
export const OWNER_MAX_BYTES = 100 * MB;
export const JOB_RETENTION_MS = 7 * 24 * 3600 * 1000;

type Media = 'photo' | 'video' | 'audio';

/** The option names Studio's own page sends for each kind of file (the runner's media/studio_job.py reads these). */
const ALLOWED: Record<Media, readonly string[]> = {
	photo: [
		'quality', 'scale_pct', 'max_dim', 'width', 'height', 'rotate_deg', 'flip_h', 'flip_v', 'crop_aspect', 'crop_rect',
		'brightness', 'contrast', 'saturation', 'sharpness', 'grayscale', 'invert', 'autocontrast', 'doc_scan', 'strip_exif',
		'transcribe_hint', 'pdf_page', 'pdf_page_mode', 'pdf_page_range', 'pdf_dpi', 'pdf_page_layout'
	],
	video: [
		'video_codec', 'resolution', 'width', 'height', 'fps', 'crf', 'target_mb', 'rotate_deg', 'flip_h', 'flip_v', 'grayscale',
		'trim_start', 'trim_end', 'speed', 'mute_audio', 'normalize_audio', 'gain_db', 'burn_subtitles'
	],
	audio: [
		'bitrate', 'sample_rate', 'channels', 'trim_start', 'trim_end', 'speed', 'pitch_semitones', 'gain_db', 'fade_in',
		'fade_out', 'normalize_audio', 'strip_silence', 'voice_clean', 'reverse'
	]
};

export function mediaTypeOf(mime: string, name: string): Media | null {
	const m = (mime || '').toLowerCase();
	const n = (name || '').toLowerCase();
	if (m.startsWith('image/') || m === 'application/pdf' || /\.(png|jpe?g|gif|webp|heic|heif|avif|bmp|tiff?|pdf)$/.test(n)) return 'photo';
	if (m.startsWith('video/') || /\.(mp4|mov|mkv|webm|avi|m4v)$/.test(n)) return 'video';
	if (m.startsWith('audio/') || /\.(mp3|m4a|wav|flac|ogg|opus|aac)$/.test(n)) return 'audio';
	return null;
}

function extOf(name: string): string {
	const m = /\.([a-z0-9]{2,5})$/i.exec(name || '');
	return m ? m[1].toLowerCase() : '';
}

function cleanValue(v: unknown): unknown {
	if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
	if (typeof v === 'boolean') return v;
	if (typeof v === 'string') return v.slice(0, 200);
	if (v && typeof v === 'object' && !Array.isArray(v)) {
		// crop_rect: { x, y, w, h } as fractions
		const out: Record<string, number> = {};
		for (const [k, n] of Object.entries(v as Record<string, unknown>).slice(0, 8)) if (typeof n === 'number' && Number.isFinite(n)) out[k] = n;
		return out;
	}
	return undefined;
}

/** A project-relative path to a .tex file: no absolute paths, no "..", plain characters. */
export function cleanTexPath(raw: string): string {
	const p = String(raw || '').trim().replace(/\\/g, '/');
	if (!p) return '';
	if (p.startsWith('/') || p.split('/').some((seg) => seg === '..' || seg === '' || seg === '.')) throw new KeyError('main must be a path inside the project', 400);
	if (!/^[A-Za-z0-9._\- /]{1,200}$/.test(p) || !/\.tex$/i.test(p)) throw new KeyError('main must name a .tex file (letters, digits, . _ - / and spaces)', 400);
	return p;
}

/** Options for a TeX job: which file to compile and with which engine. */
export function buildTexOptions(name: string, main: string, engine: string) {
	const lower = (name || '').toLowerCase();
	const isZip = lower.endsWith('.zip');
	if (!isZip && !lower.endsWith('.tex')) throw new KeyError('TeX takes a .tex file or a .zip project', 415);
	const eng = (engine || 'pdflatex').toLowerCase();
	if (!(TEX_ENGINES as readonly string[]).includes(eng)) throw new KeyError(`engine must be one of ${TEX_ENGINES.join(', ')}`, 400);
	// A single .tex is written into the job folder under its own (cleaned) name.
	const single = isZip ? '' : cleanTexPath((name.split('/').pop() || 'main.tex').replace(/[^A-Za-z0-9._\- ]/g, '_'));
	return { main: isZip ? cleanTexPath(main) : single, engine: eng, project: isZip ? 'zip' : 'single' };
}

/** Options for a job, in the same shape Studio's page sends. Throws KeyError(400). */
export function buildJobOptions(op: StudioOp, mime: string, name: string, format: string, extra: Record<string, unknown>) {
	if (!MEDIA_OPS.includes(op)) throw new KeyError('op must be convert, transcribe, ocr or tex', 400);
	const media = mediaTypeOf(mime, name);
	if (!media) throw new KeyError('Studio handles images, PDFs, video and audio', 415);
	if (op === 'ocr' && media !== 'photo') throw new KeyError('OCR takes an image or a PDF', 400);
	if (op === 'transcribe' && media === 'photo') throw new KeyError('Transcribe takes audio or video', 400);
	const fmt = String(format || '').toLowerCase().trim();
	if (op === 'convert' && !/^[a-z0-9]{2,5}$/.test(fmt)) throw new KeyError('convert needs a target format, e.g. format=mp3', 400);

	const options: Record<string, unknown> = { media_type: media };
	for (const k of ALLOWED[media]) {
		if (k in extra) {
			const v = cleanValue(extra[k]);
			if (v !== undefined) options[k] = v;
		}
	}
	options.format = op === 'convert' ? fmt : extOf(name) || (media === 'audio' ? 'mp3' : media === 'video' ? 'mp4' : 'png');
	if (op !== 'convert') {
		options.transcribe = true;
		// Just the words: no point converting a whole video to the format it already has.
		options.only_text = true;
	}
	return options;
}

/**
 * A job from Studio's own page, which sends everything on screen at once: a format, and maybe the
 * text too.
 */
export function pageJob(mime: string, name: string, raw: Record<string, unknown>): { op: StudioOp; options: Record<string, unknown> } {
	const media = mediaTypeOf(mime, name);
	if (!media) throw new KeyError('Studio handles images, PDFs, video and audio', 415);
	const options = buildJobOptions('convert', mime, name, String(raw.format || ''), raw);
	const words = raw.transcribe === true;
	if (words) options.transcribe = true;
	return { op: words ? (media === 'photo' ? 'ocr' : 'transcribe') : 'convert', options };
}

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

/** Decides where a result may be saved. Throws when saving was asked for but isn't allowed. */
export async function saveTarget(db: Database, ownerId: string, key: KeyRow | null, save: boolean, folderId: string): Promise<string | null> {
	if (!save) return null;
	if (key) {
		if (!key.can_add || key.target_type !== 'folder') {
			throw new KeyError('This key can’t save results: it can’t add files to a folder', 403);
		}
		return key.target_id;
	}
	if (folderId) {
		const f = await db
			.prepare('SELECT id FROM drive_folders WHERE id = ? AND owner_id = ? AND trashed_at = 0')
			.bind(folderId, ownerId)
			.first();
		if (!f) throw new KeyError('Folder not found', 404);
	}
	return folderId;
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

/** A job the caller may see: the owner sees all of theirs, a key only the jobs it queued. */
export async function getJob(db: Database, id: string, ownerId: string, key: KeyRow | null): Promise<JobRow> {
	const job = await db.prepare('SELECT * FROM studio_jobs WHERE id = ?').bind(id).first<JobRow>();
	const mine = job && (key ? job.key_token === key.token : !job.key_token && (!job.owner_id || job.owner_id === ownerId));
	if (!job || !mine) throw new KeyError('Job not found', 404);
	return job;
}

function summaryOf(job: Pick<JobRow, 'summary_json'>): Record<string, any> {
	try {
		return JSON.parse(job.summary_json || '{}');
	} catch {
		return {};
	}
}

/** What a caller sees about a job. Text results come inline; the converted file by URL. */
export function jobView(job: JobRow, base: string, auth: string) {
	const meta = summaryOf(job);
	const done = job.status === 'converted';
	return {
		id: job.id,
		op: job.op || 'convert',
		status: job.status,
		input_name: job.filename,
		output_name: done ? job.output_filename || meta.output_filename || '' : '',
		output_size: done ? meta.output_size_bytes || 0 : 0,
		download_url: done && job.output_r2_key ? `${base}?job=${job.id}&download=1${auth}` : '',
		text: done ? meta.transcript || '' : '',
		/** lecture_notes: where the note is in the vault. */
		note_path: done ? meta.note_path || '' : '',
		progress: job.status === 'running' ? { pct: Number(meta.progress_pct) || 0, what: String(meta.progress_what || '') } : null,
		/** TeX: the compiler's log (on success and on failure). */
		log: meta.log || '',
		error: job.status === 'error' ? meta.error || 'The job failed' : '',
		srt: done ? meta.srt || '' : '',
		vtt: done ? meta.vtt || '' : '',
		saved_file_id: job.saved_file_id || '',
		save_error: job.save_error || '',
		save_requested: job.save_folder_id !== null,
		created_at: job.created_at,
		updated_at: job.updated_at
	};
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
			db.prepare('UPDATE drive_files SET size_bytes = ?, sha256 = ?, updated_at = ? WHERE id = ?').bind(size, '', now, old.id),
			db.prepare('DELETE FROM drive_file_text WHERE file_id = ?').bind(old.id),
			db.prepare('UPDATE studio_jobs SET saved_file_id = ?, save_error = ? WHERE id = ?').bind(old.id, '', jobId)
		]);
		return { savedFileId: old.id, error: '' };
	}

	const fileId = `fil_${now.toString(36)}_${randomHex(5)}`;
	const r2Key = `drive/${ownerId}/${fileId}`;
	if (data) await bucket.put(r2Key, data);
	else await bucket.putFile(r2Key, bucket.pathOf(output.key));
	const via = key ? ` via link${key.label ? ` "${key.label}"` : ''}` : '';
	await db.batch([
		db
			.prepare(
				`INSERT INTO drive_files
				 (id, folder_id, owner_id, name, mime_type, size_bytes, r2_key, sha256, starred, description, source_device, trashed_at, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, '', 0, ?, 'studio-api', 0, ?, ?)`
			)
			.bind(fileId, folderId || '', ownerId, name.slice(0, 180), mime, size, r2Key, `Made in Studio from ${job.filename}${via}`.slice(0, 500), now, now),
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
	await db
		.prepare(
			`INSERT INTO drive_file_text (file_id, owner_id, source, text, cues, updated_at)
			 SELECT id, owner_id, ?, ?, ?, ? FROM drive_files WHERE id = ? AND owner_id = ?
			 ON CONFLICT(file_id) DO UPDATE SET source = excluded.source, text = excluded.text, cues = excluded.cues, updated_at = excluded.updated_at`
		)
		.bind(text.trim() ? (job.op === 'ocr' ? 'ocr' : 'transcript') : 'none', text, cues, now, fileId, job.owner_id)
		.run();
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
