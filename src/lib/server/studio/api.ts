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
import { KeyError, MB, type KeyRow } from '../cosmo/keys.ts';
import { summaryOf, type JobRow } from '../runner/jobs.ts';

export type StudioOp = 'convert' | 'transcribe' | 'ocr' | 'tex';
export const STUDIO_OPS: readonly StudioOp[] = ['convert', 'transcribe', 'ocr', 'tex'];
/** Ops that need a link's Studio permission; 'tex' has its own. */
export const MEDIA_OPS: readonly StudioOp[] = ['convert', 'transcribe', 'ocr'];
export const TEX_ENGINES = ['pdflatex', 'xelatex', 'lualatex'] as const;
/** TeX sources are small; a .zip project with images stays well under this. */
export const TEX_MAX_BYTES = 50 * MB;
/** Cloudflare (in front of the rig) caps a request body at 100 MB; owner uploads go in one request. */
export const OWNER_MAX_BYTES = 100 * MB;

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

/** A job the caller may see: the owner sees all of theirs, a key only the jobs it queued. */
export async function getJob(db: Database, id: string, ownerId: string, key: KeyRow | null): Promise<JobRow> {
	const job = await db.prepare('SELECT * FROM studio_jobs WHERE id = ?').bind(id).first<JobRow>();
	const mine = job && (key ? job.key_token === key.token : !job.key_token && (!job.owner_id || job.owner_id === ownerId));
	if (!job || !mine) throw new KeyError('Job not found', 404);
	return job;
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
