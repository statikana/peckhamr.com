/** What a picture file is, by its first bytes: names and types that come with files are often wrong. */
import type { Format } from '../formats.ts';

const text = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** `type`: what can be written again, or HEIC, which can't. `name`: what it's called, where it can't be written. */
export function sniff(b: Uint8Array): { type: Format | 'heic' | null; name: string } {
	const as = (type: Format | 'heic' | null, name = '') => ({ type, name });
	if (b[0] === 0xff && b[1] === 0xd8) return as('jpg');
	if (b[0] === 0x89 && text(b, 1, 4) === 'PNG') return as('png');
	if (text(b, 0, 4) === 'RIFF' && text(b, 8, 12) === 'WEBP') return as('webp');
	if (text(b, 0, 4) === '%PDF') return as('pdf');
	if (text(b, 0, 2) === 'BM') return as('bmp');
	if (/^(II\*\0|MM\0\*)$/.test(text(b, 0, 4))) return as('tiff');
	if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return as('ico');
	if (text(b, 4, 8) === 'ftyp') {
		const brands = text(b, 8, Math.min(b.length, 8 + 64));
		if (/avi[fs]/.test(brands)) return as('avif');
		if (/hei[cxms]|hev[cx]|mif1|msf1/.test(brands)) return as('heic', 'HEIC');
	}
	if (text(b, 0, 3) === 'GIF') return as(null, 'GIF');
	if (/<svg[\s>]/i.test(text(b, 0, 2000))) return as(null, 'SVG');
	return as(null);
}

/** Libjpeg's table for brightness at quality 50, in the order it's in a file. */
const HALF = [16, 11, 12, 14, 12, 10, 16, 14, 13, 14, 18, 17, 16, 19, 24, 40, 26, 24, 22, 22, 24, 49, 35, 37, 29, 40, 58, 51, 61, 60, 57, 51, 56, 55, 64, 72, 92, 78, 64, 68, 87, 69, 55, 56, 80, 109, 81, 87, 95, 98, 103, 104, 103, 62, 77, 113, 121, 112, 100, 120, 92, 101, 103, 99];

/** About the quality a JPEG was saved with, from how coarse its table is: it's written again as good, not better. */
export function jpegQuality(b: Uint8Array): number {
	const START = 92;
	for (let i = 2; i + 4 < b.length && b[i] === 0xff; ) {
		const length = (b[i + 2] << 8) | b[i + 3];
		if (b[i + 1] === 0xda) break;
		if (b[i + 1] === 0xdb && (b[i + 4] & 15) === 0) {
			const wide = b[i + 4] >> 4;
			let all = 0;
			for (let n = 0; n < 64; n++) all += (wide ? (b[i + 5 + n * 2] << 8) | b[i + 6 + n * 2] : b[i + 5 + n]) / HALF[n];
			const coarse = (all / 64) * 100;
			const quality = coarse <= 100 ? (200 - coarse) / 2 : 5000 / coarse;
			return Number.isFinite(quality) ? Math.round(Math.min(97, Math.max(50, quality))) : START;
		}
		i += 2 + length;
	}
	return START;
}
