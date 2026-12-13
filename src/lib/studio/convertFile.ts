/**
 * convertFile.ts: one-shot, client-side format conversion for a single file.
 * Used by Cosmo's "Convert" action. Images go through Canvas (plus the pure
 * BMP/TIFF/ICO encoders); video and audio go through lazy-loaded ffmpeg.wasm.
 * Text targets reuse Studio's engines: Tesseract OCR for images, Whisper for speech.
 * Nothing leaves the browser except the final upload back to Drive.
 */
import {
	AUDIO_ONLY_FORMATS,
	buildAudioFfmpegArgs,
	buildVideoFfmpegArgs,
	encodeBmp24,
	encodeTiffRgb,
	runBrowserFfmpeg,
	runBrowserPhotoOcr,
	runBrowserWhisperTranscribe,
	wrapPngAsIco,
	type ProgressCallback
} from './browserEngine.ts';
import { buildPdfFromCanvases, type PdfPageLayout } from './pdf.ts';

export type MediaKind = 'image' | 'video' | 'audio';

// No AVIF: browsers decode it but canvas.toBlob can't encode it.
export const IMAGE_TARGETS = ['jpg', 'png', 'webp', 'pdf', 'bmp', 'tiff', 'ico'] as const;
export const VIDEO_TARGETS = ['mp4', 'webm', 'mov', 'mkv', 'gif', 'mp3', 'm4a', 'wav'] as const;
export const AUDIO_TARGETS = ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'opus'] as const;

/** Text extracted from media rather than a re-encode. */
export const IMAGE_TEXT_TARGETS = ['txt'] as const;
export const AV_TEXT_TARGETS = ['txt', 'srt', 'vtt'] as const;
export const TEXT_TARGETS = new Set<string>(['txt', 'srt', 'vtt']);

/** Formats with a quality knob (lossy canvas encoders). */
export const LOSSY_IMAGE_TARGETS = new Set(['jpg', 'webp', 'pdf']);

/** Browser canvas default for image/jpeg and image/webp. */
export const DEFAULT_IMAGE_QUALITY = 92;

const IMAGE_EXT = /\.(jpe?g|png|webp|avif|gif|bmp|tiff?|ico|heic|heif|svg)$/i;
const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|avi|3gp|ogv|wmv|flv|ts|mts)$/i;
const AUDIO_EXT = /\.(mp3|m4a|aac|wav|flac|ogg|oga|opus|wma|aiff?|amr)$/i;

export function extOf(name: string): string {
	const m = /\.([^./]+)$/.exec(name || '');
	return m ? m[1].toLowerCase() : '';
}

function normExt(ext: string): string {
	if (ext === 'jpeg') return 'jpg';
	if (ext === 'tif') return 'tiff';
	return ext;
}

export function mediaKindOf(mime: string, name: string): MediaKind | null {
	const m = (mime || '').toLowerCase();
	// Animated GIFs are better served by ffmpeg (keeps frames) than canvas.
	if (m === 'image/gif' || extOf(name) === 'gif') return 'video';
	if (m.startsWith('image/') || IMAGE_EXT.test(name)) return 'image';
	if (m.startsWith('video/') || VIDEO_EXT.test(name)) return 'video';
	if (m.startsWith('audio/') || AUDIO_EXT.test(name)) return 'audio';
	return null;
}

/** Output formats offered for a file, excluding its own format for images and audio. */
export function convertTargetsFor(mime: string, name: string): string[] {
	const kind = mediaKindOf(mime, name);
	const own = normExt(extOf(name));
	if (kind === 'image') return IMAGE_TARGETS.filter((t) => t !== own);
	if (kind === 'audio') return AUDIO_TARGETS.filter((t) => t !== own);
	if (kind === 'video') {
		// Same-container video re-encode is kept: it doubles as "compress / downscale".
		const list: string[] = [...VIDEO_TARGETS];
		if (own === 'gif') return list.filter((t) => t !== 'gif' && !AUDIO_ONLY_FORMATS.has(t));
		return list;
	}
	return [];
}

/** OCR for images; transcript / subtitles for anything with an audio track. */
export function textTargetsFor(mime: string, name: string): string[] {
	const kind = mediaKindOf(mime, name);
	if (kind === 'image') return [...IMAGE_TEXT_TARGETS];
	if (kind === 'audio') return [...AV_TEXT_TARGETS];
	// GIFs have no audio to transcribe.
	if (kind === 'video' && extOf(name) !== 'gif' && mime !== 'image/gif') return [...AV_TEXT_TARGETS];
	return [];
}

/** `photo.heic` + `jpg` -> `photo.jpg`; avoids clobbering the source name when re-encoding. */
export function convertedName(sourceName: string, target: string, taken: Iterable<string> = []): string {
	const stem = sourceName.replace(/\.[^./]+$/, '') || 'converted';
	const used = new Set(Array.from(taken, (n) => n.toLowerCase()));
	used.add(sourceName.toLowerCase());
	let candidate = `${stem}.${target}`;
	for (let i = 1; used.has(candidate.toLowerCase()); i++) {
		candidate = i === 1 ? `${stem}_converted.${target}` : `${stem}_converted_${i}.${target}`;
	}
	return candidate;
}

export interface ConvertOptions {
	target: string;
	/** 1-100, lossy image formats only. */
	quality: number;
	/** Longest edge in px for images, 0 = keep. */
	maxEdge: number;
	/** '' = keep, else a key like '1080p' for video. */
	resolution: string;
	/** Audio bitrate like '192k'. */
	bitrate: string;
	/** PDF page size, images only. */
	pageLayout?: PdfPageLayout;
}

const IMAGE_MIME: Record<string, string> = {
	jpg: 'image/jpeg',
	png: 'image/png',
	webp: 'image/webp',
	bmp: 'image/bmp',
	tiff: 'image/tiff',
	ico: 'image/x-icon',
	pdf: 'application/pdf'
};

export function mimeForTarget(target: string): string {
	if (IMAGE_MIME[target]) return IMAGE_MIME[target];
	const map: Record<string, string> = {
		mp4: 'video/mp4',
		webm: 'video/webm',
		mov: 'video/quicktime',
		mkv: 'video/x-matroska',
		gif: 'image/gif',
		mp3: 'audio/mpeg',
		m4a: 'audio/mp4',
		wav: 'audio/wav',
		flac: 'audio/flac',
		ogg: 'audio/ogg',
		opus: 'audio/opus',
		txt: 'text/plain',
		srt: 'application/x-subrip',
		vtt: 'text/vtt'
	};
	return map[target] || 'application/octet-stream';
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob | null> {
	return new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
}

async function decodeImage(file: File): Promise<ImageBitmap> {
	try {
		return await createImageBitmap(file, { imageOrientation: 'from-image' });
	} catch {
		throw new Error(
			/\.(heic|heif)$/i.test(file.name)
				? 'This browser cannot decode HEIC. Open Cosmo in Safari to convert it.'
				: 'This browser cannot decode this image.'
		);
	}
}

/** OCR an image; '' when nothing readable. */
export async function ocrText(file: File, onProgress?: ProgressCallback): Promise<string> {
	onProgress?.(5, 'decoding image...');
	const bitmap = await decodeImage(file);
	const canvas = document.createElement('canvas');
	canvas.width = bitmap.width;
	canvas.height = bitmap.height;
	const ctx = canvas.getContext('2d')!;
	ctx.fillStyle = '#fff';
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.drawImage(bitmap, 0, 0);
	bitmap.close();
	return (await runBrowserPhotoOcr(canvas, onProgress)).trim();
}

async function ocrImage(file: File, onProgress?: ProgressCallback): Promise<Blob> {
	const text = await ocrText(file, onProgress);
	if (!text) throw new Error('No text found in this image.');
	return new Blob([text + '\n'], { type: 'text/plain' });
}

/** Whisper transcript (plain + SRT + VTT) for anything with an audio track. */
export async function transcribeMedia(
	file: File,
	onProgress?: ProgressCallback
): Promise<{ transcript: string; srt: string; vtt: string }> {
	try {
		return await runBrowserWhisperTranscribe(file, onProgress);
	} catch {
		// WebAudio can't demux every container (mkv, mov, ...): pull a WAV out with ffmpeg first.
		onProgress?.(3, 'extracting audio track...');
		const { blob } = await runBrowserFfmpeg(
			file,
			'wav',
			(i, o) => ['-y', '-i', i, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', o],
			onProgress
		);
		return await runBrowserWhisperTranscribe(new File([blob], 'audio.wav', { type: 'audio/wav' }), onProgress);
	}
}

async function transcribe(file: File, target: string, onProgress?: ProgressCallback): Promise<Blob> {
	const res = await transcribeMedia(file, onProgress);
	const body = target === 'srt' ? res.srt : target === 'vtt' ? res.vtt : res.transcript;
	if (!body.trim()) throw new Error('No speech detected.');
	return new Blob([body.trimEnd() + '\n'], { type: mimeForTarget(target) });
}

async function convertImage(file: File, opts: ConvertOptions, onProgress?: ProgressCallback): Promise<Blob> {
	onProgress?.(10, 'decoding image...');
	const bitmap = await decodeImage(file);

	let w = bitmap.width;
	let h = bitmap.height;
	const edge = opts.target === 'ico' ? 256 : opts.maxEdge;
	if (edge > 0 && Math.max(w, h) > edge) {
		const s = edge / Math.max(w, h);
		w = Math.max(1, Math.round(w * s));
		h = Math.max(1, Math.round(h * s));
	}
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d')!;
	// JPEG/BMP/TIFF/PDF pages have no alpha: flatten onto white instead of black.
	if (['jpg', 'bmp', 'tiff', 'pdf'].includes(opts.target)) {
		ctx.fillStyle = '#fff';
		ctx.fillRect(0, 0, w, h);
	}
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(bitmap, 0, 0, w, h);
	bitmap.close();

	onProgress?.(60, `encoding ${opts.target.toUpperCase()}...`);
	const t = opts.target;
	if (t === 'pdf') {
		return buildPdfFromCanvases([canvas], opts.pageLayout || 'fit', opts.quality);
	}
	if (t === 'bmp' || t === 'tiff') {
		const data = ctx.getImageData(0, 0, w, h).data;
		const bytes = t === 'bmp' ? encodeBmp24(data, w, h) : encodeTiffRgb(data, w, h);
		return new Blob([bytes.slice()], { type: IMAGE_MIME[t] });
	}
	if (t === 'ico') {
		const png = await canvasToBlob(canvas, 'image/png');
		if (!png) throw new Error('PNG encode failed');
		const ico = wrapPngAsIco(new Uint8Array(await png.arrayBuffer()), w, h);
		return new Blob([ico.slice()], { type: IMAGE_MIME.ico });
	}
	const mime = IMAGE_MIME[t];
	const q = LOSSY_IMAGE_TARGETS.has(t) ? Math.max(1, Math.min(100, opts.quality)) / 100 : undefined;
	const blob = await canvasToBlob(canvas, mime, q);
	// Unsupported encoders silently fall back to PNG; don't save a PNG named .webp.
	if (!blob || blob.type !== mime) {
		throw new Error(`This browser cannot encode ${t.toUpperCase()}.`);
	}
	return blob;
}

async function convertAv(
	file: File,
	kind: 'video' | 'audio',
	opts: ConvertOptions,
	onProgress?: ProgressCallback
): Promise<Blob> {
	const t = opts.target;
	const audioOut = AUDIO_ONLY_FORMATS.has(t);
	const { blob } = await runBrowserFfmpeg(
		file,
		t,
		(inName, outName) =>
			kind === 'audio' || audioOut
				? buildAudioFfmpegArgs(inName, outName, {
						format: t,
						bitrate: opts.bitrate || '192k',
						sampleRate: 0,
						channels: 0,
						trimStart: '',
						trimEnd: '',
						speed: 1,
						pitchSemitones: 0,
						gainDb: 0,
						fadeIn: 0,
						fadeOut: 0,
						normalize: false,
						stripSilence: false,
						voiceClean: false,
						reverse: false
					})
				: buildVideoFfmpegArgs(inName, outName, {
						format: t,
						videoCodec: '',
						resolution: opts.resolution,
						customW: 0,
						customH: 0,
						fps: 0,
						crf: 23,
						targetMb: 0,
						rotateDeg: 0,
						flipH: false,
						flipV: false,
						grayscale: false,
						trimStart: '',
						trimEnd: '',
						speed: 1,
						mute: false,
						normalize: false,
						gainDb: 0
					}),
		onProgress
	);
	return blob;
}

export async function convertMediaFile(
	file: File,
	opts: ConvertOptions,
	onProgress?: ProgressCallback
): Promise<Blob> {
	const kind = mediaKindOf(file.type, file.name);
	if (!kind) throw new Error('Not an image, video or audio file.');
	if (TEXT_TARGETS.has(opts.target)) {
		return kind === 'image' ? ocrImage(file, onProgress) : transcribe(file, opts.target, onProgress);
	}
	if (kind === 'image') return convertImage(file, opts, onProgress);
	return convertAv(file, kind, opts, onProgress);
}
