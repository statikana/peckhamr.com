/**
 * extractText.ts: pulls searchable text out of a file in the browser, for Cosmo's
 * "search inside media". Images: Tesseract OCR. PDFs: the embedded text layer.
 * Audio/video: Whisper transcript. All English-only, all local.
 */
import type { ProgressCallback } from './browserEngine.ts';
import { extOf, mediaKindOf, ocrText, transcribeMedia } from './convertFile.ts';

export type TextSource = 'ocr' | 'pdf' | 'transcript';

export function isPdf(mime: string, name: string): boolean {
	return (mime || '').toLowerCase() === 'application/pdf' || extOf(name) === 'pdf';
}

/** Which extractor applies to a file, or null if it has no text to find. */
export function indexSourceFor(mime: string, name: string): TextSource | null {
	if (isPdf(mime, name)) return 'pdf';
	const kind = mediaKindOf(mime, name);
	if (kind === 'image') return extOf(name) === 'svg' ? null : 'ocr';
	if (kind === 'audio') return 'transcript';
	// GIFs are routed as video for conversion but have no audio.
	if (kind === 'video') return extOf(name) === 'gif' || mime === 'image/gif' ? null : 'transcript';
	return null;
}

/** Transcription runs at roughly real time on a laptop, so it's opt-in for bulk indexing. */
export function isSlowSource(source: TextSource): boolean {
	return source === 'transcript';
}

/** Collapse layout whitespace while keeping paragraph/page breaks. */
export function normalizeExtractedText(text: string): string {
	return text
		.replace(/\r\n?/g, '\n')
		.replace(/[ \t\f\v ]+/g, ' ')
		.replace(/ *\n */g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

const PDFJS_BASE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build';
let _pdfjs: Promise<any> | null = null;

function loadPdfJs(): Promise<any> {
	if (!_pdfjs) {
		_pdfjs = (async () => {
			const pdfjs: any = await import(/* @vite-ignore */ `${PDFJS_BASE}/pdf.min.mjs`);
			pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS_BASE}/pdf.worker.min.mjs`;
			return pdfjs;
		})().catch((e) => {
			_pdfjs = null;
			throw e;
		});
	}
	return _pdfjs;
}

/** Text layer of a PDF ('' for scanned PDFs with no text). */
export async function pdfText(file: File, onProgress?: ProgressCallback, maxPages = 300): Promise<string> {
	onProgress?.(5, 'loading pdf.js...');
	const pdfjs = await loadPdfJs();
	const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
	try {
		const pages = Math.min(doc.numPages, maxPages);
		const parts: string[] = [];
		for (let i = 1; i <= pages; i++) {
			const page = await doc.getPage(i);
			const content = await page.getTextContent();
			parts.push(
				content.items
					.map((it: { str?: string; hasEOL?: boolean }) => (it.str || '') + (it.hasEOL ? '\n' : ''))
					.join(' ')
			);
			onProgress?.(Math.round((i / pages) * 100), `reading page ${i}/${pages}...`);
		}
		return normalizeExtractedText(parts.join('\n\n'));
	} finally {
		await doc.destroy?.();
	}
}

export async function extractSearchText(
	file: File,
	source: TextSource,
	onProgress?: ProgressCallback
): Promise<string> {
	if (source === 'pdf') return pdfText(file, onProgress);
	if (source === 'ocr') return normalizeExtractedText(await ocrText(file, onProgress));
	return normalizeExtractedText((await transcribeMedia(file, onProgress)).transcript);
}
