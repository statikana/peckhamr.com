/** Studio's conversions in this browser. (The same on the rig: rigConvert.ts.) */
import { adjustPhoto } from './adjustPhoto.ts';
import { AUDIO_ONLY_FORMATS, buildAudioFfmpegArgs, buildVideoFfmpegArgs, runBrowserFfmpeg, runBrowserPhotoOcr, runBrowserWhisperTranscribe, type ProgressCallback } from './browserEngine.ts';
import { encodeImage, newCanvas } from './encodeImage.ts';
import { buildPdfFromCanvases } from './pdf.ts';
import { drawPage, openPdf, pagesInRange } from './pdfjs.ts';
import { renderWav } from './renderAudio.ts';
import type { AudioSettings, PdfSettings, PhotoSettings, VideoSettings } from './settings.ts';
import { stitchLayout } from './stitch.ts';

export type Kind = 'photo' | 'video' | 'audio';

/** One finished file. */
export interface Made {
	id: string;
	from: string;
	name: string;
	kind: Kind;
	bytesBefore: number;
	bytes: number;
	/** "900x600", "3 pages (PDF)" */
	size?: string;
	url: string;
	text?: string;
	srt?: string;
	vtt?: string;
	seconds?: number;
	by: string;
}

export interface PhotoJob {
	photo: PhotoSettings;
	pdf: PdfSettings;
	/** The page on screen, for "current page only". */
	page: number;
	natural: { w: number; h: number };
	say: ProgressCallback;
}

export const isPdf = (f: File) => f.type.toLowerCase() === 'application/pdf' || /\.pdf$/i.test(f.name);
export const stem = (name: string) => name.replace(/\.[^./]+$/, '');

const made = (started: number, file: Pick<File, 'name' | 'size'>, blob: Blob, rest: Pick<Made, 'name' | 'kind' | 'by'> & Partial<Made>): Made => ({
	id: crypto.randomUUID(),
	from: file.name,
	bytesBefore: file.size,
	bytes: blob.size,
	url: URL.createObjectURL(blob),
	seconds: Number(((performance.now() - started) / 1000).toFixed(2)),
	...rest
});

async function saveCanvas(canvas: HTMLCanvasElement, file: File, suffix: string, started: number, by: string, { photo, pdf, say }: PhotoJob): Promise<Made> {
	const blob = await encodeImage(canvas, photo.format, photo.quality, pdf.layout);
	const size = `${canvas.width}x${canvas.height}`;
	const asPdf = photo.format === 'pdf';
	const text = photo.ocr ? await runBrowserPhotoOcr(canvas, say) : '';
	return made(started, file, blob, {
		name: `${stem(file.name)}${suffix}${asPdf ? '' : `_${size}`}.${photo.format}`,
		kind: 'photo',
		size: asPdf ? `${size} (PDF)` : size,
		text: text || undefined,
		by: photo.ocr ? `${by} + tesseract` : by
	});
}

export async function convertPhoto(file: File, job: PhotoJob): Promise<Made[]> {
	const started = performance.now();
	if (isPdf(file)) return convertPdf(file, job, started);
	const canvas = adjustPhoto(await createImageBitmap(file), job.photo, job.natural);
	return [await saveCanvas(canvas, file, '', started, 'browser-canvas', job)];
}

async function convertPdf(file: File, job: PhotoJob, started: number): Promise<Made[]> {
	const { photo, pdf, say } = job;
	const by = 'browser-pdf.js';
	const doc = await openPdf(file);
	const all = Array.from({ length: doc.numPages }, (_, i) => i + 1);
	const chosen = pdf.pages === 'current' ? [job.page] : pdf.pages === 'range' ? pagesInRange(pdf.range, doc.numPages) : all;
	const numbers = chosen.length ? chosen : [job.page];
	const pages: HTMLCanvasElement[] = [];
	for (const [i, n] of numbers.entries()) {
		say(Math.round((i / numbers.length) * 90), `drawing page ${n} of ${doc.numPages}`);
		pages.push(await drawPage(doc, n, pdf.dpi));
	}
	const natural = pages.length === 1 ? job.natural : null;

	// All pages in one picture, one above the other or side by side.
	const wide = pdf.pages === 'stitch-h';
	if ((wide || pdf.pages === 'stitch') && pages.length > 1) {
		const layout = stitchLayout(pages.map((p) => ({ w: p.width, h: p.height })), wide ? 'horizontal' : 'vertical');
		const { canvas, ctx } = newCanvas(layout.width, layout.height, true);
		pages.forEach((p, i) => ctx.drawImage(p, layout.positions[i].x, layout.positions[i].y));
		return [await saveCanvas(adjustPhoto(canvas, photo, null), file, `_stitched${wide ? '_h' : ''}_${pages.length}p`, started, by, job)];
	}
	if (photo.format === 'pdf') {
		const blob = buildPdfFromCanvases(pages.map((p) => adjustPhoto(p, photo, natural)), pdf.layout, photo.quality);
		return [made(started, file, blob, { name: `${stem(file.name)}_${pages.length}p.pdf`, kind: 'photo', size: `${pages.length} page(s)`, by })];
	}
	const out: Made[] = [];
	for (const [i, p] of pages.entries()) out.push(await saveCanvas(adjustPhoto(p, photo, natural), file, doc.numPages > 1 ? `_p${numbers[i]}` : '', started, by, job));
	return out;
}

/** Several pictures and PDFs in one PDF. */
export async function mergeToPdf(files: File[], { photo, pdf, say }: PhotoJob): Promise<Made> {
	const started = performance.now();
	const pages: HTMLCanvasElement[] = [];
	for (const [i, f] of files.entries()) {
		say(Math.round((i / files.length) * 90), `adding ${i + 1} of ${files.length}: ${f.name}`);
		if (isPdf(f)) {
			const doc = await openPdf(f);
			for (let n = 1; n <= doc.numPages; n++) pages.push(adjustPhoto(await drawPage(doc, n, pdf.dpi), photo, null));
		} else pages.push(adjustPhoto(await createImageBitmap(f), photo, null));
	}
	const all = { name: `${files.length} files`, size: files.reduce((n, f) => n + f.size, 0) };
	return made(started, all, buildPdfFromCanvases(pages, pdf.layout, photo.quality), {
		name: `${stem(files[0].name)}_merged_${pages.length}p.pdf`,
		kind: 'photo',
		size: `${pages.length} pages (PDF)`,
		by: 'browser-pdf-builder'
	});
}

/** Words of a recording. Nothing for silence. */
async function words(file: File, say: ProgressCallback) {
	const { transcript, srt, vtt } = await runBrowserWhisperTranscribe(file, say);
	return { text: transcript || undefined, srt: srt || undefined, vtt: vtt || undefined };
}

export async function convertVideo(file: File, v: VideoSettings, durationSec: number | undefined, say: ProgressCallback): Promise<Made> {
	const started = performance.now();
	const { blob, outputName } = await runBrowserFfmpeg(
		file,
		v.format,
		(input, output) =>
			buildVideoFfmpegArgs(input, output, { ...v, videoCodec: v.codec, customW: 0, customH: 0, durationSec }),
		say
	);
	return made(started, file, blob, {
		name: outputName,
		kind: AUDIO_ONLY_FORMATS.has(v.format) ? 'audio' : 'video',
		...(v.transcribe ? await words(file, say) : {}),
		by: v.transcribe ? 'browser (ffmpeg.wasm + whisper)' : 'browser (ffmpeg.wasm)'
	});
}

export async function convertAudio(file: File, a: AudioSettings, durationSec: number | undefined, say: ProgressCallback): Promise<Made> {
	const started = performance.now();
	let out: { blob: Blob; name: string; by: string };
	if (a.format === 'wav' && !a.stripSilence) {
		say(20, 'rendering wav');
		out = { blob: await renderWav(file, a), name: `${stem(file.name)}_conv.wav`, by: 'browser (webaudio)' };
	} else {
		const { blob, outputName } = await runBrowserFfmpeg(file, a.format, (input, output) => buildAudioFfmpegArgs(input, output, { ...a, pitchSemitones: a.pitch, durationSec }), say);
		out = { blob, name: outputName, by: 'browser (ffmpeg.wasm)' };
	}
	return made(started, file, out.blob, {
		name: out.name,
		kind: 'audio',
		...(a.transcribe ? await words(file, say) : {}),
		by: a.transcribe ? `${out.by} + whisper` : out.by
	});
}
