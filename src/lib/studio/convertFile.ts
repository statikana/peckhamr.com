/**
 * convertFile.ts: one-shot, client-side format conversion for a single file.
 * Used by Cosmo's "Convert" action. Images go through Canvas and
 * encodeImage.ts; video and audio go through Studio's ffmpeg (stack/media).
 * Text targets reuse Studio's engines: Tesseract OCR for images, Whisper for speech.
 * Nothing leaves the browser except the final upload back to Drive.
 */
import { hear, runBrowserPhotoOcr, type ProgressCallback } from './browserEngine.ts';
import { IMAGE_MIME, encodeImage, flattensAlpha, newCanvas } from './encodeImage.ts';
import type { PdfPageLayout } from './pdf.ts';
import { toSrt, toVtt } from './stack/media/cues.ts';
import type { MediaTo } from './stack/media/formats.ts';

export const AUDIO_ONLY_FORMATS = new Set(['mp3', 'wav', 'm4a', 'flac', 'ogg', 'opus']);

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
	const { canvas, ctx } = newCanvas(bitmap.width, bitmap.height, true);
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
	onProgress?.(3, 'getting the sound out...');
	// Only when it's asked for: it has all of video and sound with it.
	const { samplesOf } = await import('./stack/media/once.ts');
	const { text, cues } = await hear(await samplesOf(file), onProgress);
	return { transcript: text, srt: toSrt(cues), vtt: cues.length ? toVtt(cues) : '' };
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
	const { canvas, ctx } = newCanvas(w, h, flattensAlpha(opts.target));
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(bitmap, 0, 0, w, h);
	bitmap.close();

	onProgress?.(60, `encoding ${opts.target.toUpperCase()}...`);
	return encodeImage(canvas, opts.target, opts.quality, opts.pageLayout);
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
	const { convertOnce } = await import('./stack/media/once.ts');
	return convertOnce(file, opts.target as MediaTo, { shortest: parseInt(opts.resolution) || 0, bitrate: parseInt(opts.bitrate) || 192 }, onProgress);
}
