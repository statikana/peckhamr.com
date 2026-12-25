/**
 * Cosmo's files as passages for search and Ask: a PDF by page, slides by slide, a Word file or a
 * text file by heading or stretch, a recording by stretch of its transcript (with the minute when
 * it's known), a picture by what's written and shown on it. For PDFs and pictures that is what the
 * rig's vision model read (pages.ts). Long pieces are cut at paragraph or sentence boundaries,
 * with a little overlap, so each passage is about one idea and fits a prompt.
 */
import { readFile } from 'node:fs/promises';
import { sectionsOf } from '../../notes/sections.ts';
import type { Passage, PassageKind } from './store.ts';
import { readZip } from './zip.ts';

/** About this many characters per passage (~350 tokens), and this much carried into the next. */
export const PASSAGE_CHARS = 1400;
const OVERLAP = 150;
/** Files bigger than this aren't read (a 300-page book is ~2 MB of text, far below). */
export const MAX_FILE_BYTES = 200 * 1024 * 1024;

export type FileKind = 'pdf' | 'slides' | 'doc' | 'text' | 'recording' | 'image';

/** What kind of document a file is for the index, or null if it isn't one. */
export function fileKind(name: string, mime: string): FileKind | null {
	const ext = name.toLowerCase().split('.').pop() ?? '';
	if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
	if (ext === 'pptx') return 'slides';
	if (ext === 'docx') return 'doc';
	if (['md', 'markdown', 'txt', 'tex', 'csv', 'rst', 'org'].includes(ext) || mime.startsWith('text/')) return 'text';
	if (mime.startsWith('video/') || mime.startsWith('audio/')) return 'recording';
	if (mime.startsWith('image/')) return 'image';
	return null;
}

/** Goes into each file's stamp (documents.ts): raise it when reading changes, and every file is read again. */
export const READ_VERSION = 6;

/**
 * Text people don't see: LaTeXiT stores each equation's source in the PDF as text
 * (<latexit sha1_base64="...">AAAB8...</latexit>), a page of base64 per formula. Any other unbroken
 * run that long isn't prose either.
 */
export function scrub(text: string): string {
	return text
		.replace(/<latexit[\s\S]*?(?:<\/latexit>|$)/g, ' ')
		.replace(/^[^<]*<\/latexit>/g, ' ')
		.replace(/[A-Za-z0-9+/=]{80,}/g, ' ');
}

/**
 * One line per paragraph, no layout runs of spaces, and plain letters: math fonts and ligatures
 * have characters of their own (𝑥, 𝝌, ﬁ) that nobody types into a search.
 */
export function tidy(text: string): string {
	return text
		.normalize('NFKC')
		.replace(/\r\n?/g, '\n')
		.replace(/[ \t\f\v ]+/g, ' ')
		.replace(/ *\n */g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

/** Cuts text into pieces of about PASSAGE_CHARS, at paragraph, then sentence, then word boundaries. */
export function cut(text: string, size = PASSAGE_CHARS, overlap = OVERLAP): string[] {
	const t = tidy(text);
	if (t.length <= size) return t ? [t] : [];
	const out: string[] = [];
	let start = 0;
	while (start < t.length) {
		let end = Math.min(t.length, start + size);
		if (end < t.length) {
			const window = t.slice(start + Math.floor(size * 0.5), end);
			const at = Math.max(window.lastIndexOf('\n\n'), -1);
			const sentence = at >= 0 ? at : Math.max(window.lastIndexOf('. '), window.lastIndexOf('? '), window.lastIndexOf('! '), window.lastIndexOf('\n'));
			const space = sentence >= 0 ? sentence + 1 : window.lastIndexOf(' ');
			if (space > 0) end = start + Math.floor(size * 0.5) + space;
		}
		out.push(t.slice(start, end).trim());
		if (end >= t.length) break;
		start = Math.max(end - overlap, start + 1);
		// Start the overlap on a word.
		const sp = t.indexOf(' ', start);
		if (sp > 0 && sp < end) start = sp + 1;
	}
	return out.filter(Boolean);
}

/** "h:mm:ss" or "m:ss" for a moment in a recording. */
export function clock(seconds: number): string {
	const s = Math.max(0, Math.floor(seconds));
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const sec = String(s % 60).padStart(2, '0');
	return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

interface Piece {
	place: string;
	at: number;
	text: string;
}

async function pdfPages(path: string): Promise<Piece[]> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const task = pdfjs.getDocument({ data: new Uint8Array(await readFile(path)), useSystemFonts: true, disableFontFace: true, verbosity: 0 });
	const doc = await task.promise;
	try {
		const out: Piece[] = [];
		for (let i = 1; i <= Math.min(doc.numPages, 1000); i++) {
			const page = await doc.getPage(i);
			const content = await page.getTextContent();
			const text = content.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : '') : '')).join('');
			out.push({ place: `p. ${i}`, at: i, text: scrub(text) });
			page.cleanup();
		}
		return out;
	} finally {
		await task.destroy();
	}
}

/**
 * The words of an Office XML part, a paragraph per line: only its text runs (<a:t> in slides, <w:t>
 * in Word, <m:t> in equations). Everything else in there with text is for the program: animation
 * names, table style ids, and fallback copies of the equations.
 */
export function officeText(xml: string): string {
	return [...xml.replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, '').matchAll(/<(?:a|w|m):t(?:\s[^>]*)?>([^<]*)<\/(?:a|w|m):t>|<\/(?:a|w):p>|<(?:a|w):(?:br|tab)\b[^>]*\/>/g)]
		.map(([whole, words]) => words ?? (whole.startsWith('</') ? '\n' : ' '))
		.join('')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
		.replace(/&amp;/g, '&');
}

async function slides(path: string): Promise<Piece[]> {
	const zip = readZip(await readFile(path));
	const numbered = (prefix: string) =>
		[...zip.keys()]
			.map((k) => ({ k, n: Number(new RegExp(`^${prefix}(\\d+)\\.xml$`).exec(k)?.[1]) }))
			.filter((x) => x.n > 0)
			.sort((a, b) => a.n - b.n);
	const notes = new Map(numbered('ppt/notesSlides/notesSlide').map(({ k, n }) => [n, officeText(zip.get(k)!().toString('utf8'))]));
	return numbered('ppt/slides/slide').map(({ k, n }) => {
		const said = notes.get(n)?.replace(/^\s*\d+\s*$/m, '').trim();
		return { place: `slide ${n}`, at: n, text: officeText(zip.get(k)!().toString('utf8')) + (said ? `\n\nSpeaker notes: ${said}` : '') };
	});
}

async function word(path: string): Promise<Piece[]> {
	const doc = readZip(await readFile(path)).get('word/document.xml');
	if (!doc) throw new Error('no word/document.xml in it');
	return [{ place: '', at: 0, text: officeText(doc().toString('utf8')) }];
}

async function plainText(path: string, name: string): Promise<Piece[]> {
	const text = (await readFile(path, 'utf8')).replace(/\u0000/g, '');
	if (/\.(md|markdown)$/i.test(name)) return sectionsOf(text).map((s) => ({ place: s.heading, at: 0, text: s.body }));
	return [{ place: '', at: 0, text }];
}

/** The lines of an SRT file with the second each starts at. */
export function cuesOf(srt: string): Array<[number, string]> {
	return srt.split(/\n\s*\n/).flatMap((block) => {
		const m = /(\d+):(\d\d):(\d\d)[,.]\d+ --> [^\n]*\n([\s\S]+)/.exec(block);
		return m ? [[Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]), m[4].replace(/\s+/g, ' ').trim()] as [number, string]] : [];
	});
}

/** A transcript with times ([seconds, text] per line of speech) in stretches of about two minutes. */
export function stretches(cues: Array<[number, string]>, seconds = 120): Piece[] {
	const out: Piece[] = [];
	let cur: Piece | null = null;
	for (const [t, text] of cues) {
		if (!cur || t - cur.at >= seconds || cur.text.length >= PASSAGE_CHARS) {
			cur = { place: clock(t), at: Math.floor(t), text: '' };
			out.push(cur);
		}
		cur.text += (cur.text ? ' ' : '') + text.trim();
	}
	return out;
}

/**
 * A page as the model read it, which has the formulas, the handwriting and the figures, and with it
 * the lines of the page's own text that aren't in there. The model can misread a name or a number;
 * the file itself can't. If much is missing, all of the own text comes along.
 */
export function fuller(own: string, read: string): string {
	if (!read) return own;
	const words = (s: string) => s.toLowerCase().match(/\p{L}{4,}|\d{2,}/gu) ?? [];
	const mine = tidy(own).replace(/(\p{Ll})-\n(\p{Ll})/gu, '$1$2');
	const has = new Set(words(tidy(read)));
	const missing = (s: string) => words(s).filter((w) => !has.has(w));
	const all = words(mine);
	if (all.length > 8 && missing(mine).length > 0.3 * all.length) return `${read}\n\n${own}`;
	// A formula in the file's own text is a row of loose signs: only lines of words are worth having.
	const lost = mine.split('\n').filter((l) => missing(l).length && words(l).join('').length > 0.5 * l.replace(/\s/g, '').length);
	return lost.length ? `${read}\n\nExactly as in the file: ${lost.join(' / ')}` : read;
}

/** The passages of one file, and how many pages it has (PDFs only). Recordings and pictures come with their text already read. */
export async function filePassages(
	file: { name: string; mime: string; path: string; course: string },
	kind: FileKind,
	/** Transcript or OCR text, and what the model read on each page. */
	read: { text?: string; cues?: Array<[number, string]>; pages?: Map<number, string> } = {}
): Promise<{ passages: Passage[]; pages: number }> {
	let pieces: Piece[];
	let as: PassageKind;
	let pages = 0;
	switch (kind) {
		case 'pdf':
			[pieces, as] = [await pdfPages(file.path), 'pdf'];
			pages = pieces.length;
			for (const p of pieces) p.text = fuller(p.text, read.pages?.get(p.at) ?? '');
			break;
		case 'slides':
			[pieces, as] = [await slides(file.path), 'slides'];
			break;
		case 'doc':
			[pieces, as] = [await word(file.path), 'doc'];
			break;
		case 'text':
			[pieces, as] = [await plainText(file.path, file.name), 'text'];
			break;
		case 'recording':
			[pieces, as] = [read.cues?.length ? stretches(read.cues) : [{ place: '', at: 0, text: read.text ?? '' }], 'transcript'];
			break;
		case 'image':
			[pieces, as] = [[{ place: '', at: 0, text: read.pages?.get(1) || read.text || '' }], 'ocr'];
			break;
	}
	const out: Passage[] = [];
	for (const p of pieces) {
		// A page of only a page number, or a picture's stray letters, answers nothing.
		if ((p.text.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 8) continue;
		const parts = cut(p.text);
		parts.forEach((body, i) => out.push({ kind: as, title: file.name, course: file.course, place: parts.length > 1 && !p.place ? `part ${out.length + 1}` : p.place, at: p.at, body }));
	}
	return { passages: out, pages };
}
