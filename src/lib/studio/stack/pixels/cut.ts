/** Taking a piece out of a picture, and putting one into a larger one. */
import { blank, rgbOf, whole, type Pixels } from './pixels.ts';

export function cut(p: Pixels, x: number, y: number, w: number, h: number): Pixels {
	if (!x && !y && w === p.w && h === p.h) return p;
	const out = blank(w, h);
	const [from, to] = [whole(p.data), whole(out.data)];
	for (let row = 0; row < h; row++) to.set(from.subarray((y + row) * p.w + x, (y + row) * p.w + x + w), row * w);
	return out;
}

/** On a sheet of `w` × `h` in this color ('none': see-through), with its corner at `x`, `y`. */
export function placed(p: Pixels, w: number, h: number, x: number, y: number, under: string): Pixels {
	const out = blank(w, h);
	const to = whole(out.data);
	if (under !== 'none') {
		const [r, g, b] = rgbOf(under);
		to.fill(((255 << 24) | (b << 16) | (g << 8) | r) >>> 0);
	}
	const from = whole(p.data);
	for (let row = 0; row < p.h; row++) to.set(from.subarray(row * p.w, (row + 1) * p.w), (y + row) * w + x);
	return out;
}
