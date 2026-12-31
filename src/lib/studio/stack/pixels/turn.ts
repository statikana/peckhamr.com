/**
 * Turning. Quarter turns and mirroring only move pixels around, so nothing is lost. Any other angle works
 * out each new pixel from the sixteen around where it came from, which keeps it about as sharp as it was.
 */
import { blank, rgbOf, solid, whole, type Pixels } from './pixels.ts';

/** By 90, 180 or 270 degrees, clockwise. */
export function quarter(p: Pixels, degrees: number): Pixels {
	const turns = (((degrees / 90) % 4) + 4) % 4;
	if (!turns) return p;
	const { w, h } = p;
	const from = whole(p.data);
	if (turns === 2) {
		from.reverse();
		return p;
	}
	const out = blank(h, w);
	const to = whole(out.data);
	// In small squares: straight down, every pixel would come from another piece of memory.
	const SIDE = 32;
	for (let top = 0; top < h; top += SIDE) {
		for (let left = 0; left < w; left += SIDE) {
			for (let y = top, end = Math.min(h, top + SIDE); y < end; y++) {
				for (let x = left, stop = Math.min(w, left + SIDE); x < stop; x++) {
					to[turns === 1 ? x * h + h - 1 - y : (w - 1 - x) * h + y] = from[y * w + x];
				}
			}
		}
	}
	return out;
}

export function mirror(p: Pixels, how: 'sideways' | 'upside down'): void {
	const px = whole(p.data);
	const { w, h } = p;
	if (how === 'sideways') for (let y = 0; y < h; y++) px.subarray(y * w, (y + 1) * w).reverse();
	else {
		const row = new Uint32Array(w);
		for (let y = 0; y < h >> 1; y++) {
			const other = (h - 1 - y) * w;
			row.set(px.subarray(y * w, (y + 1) * w));
			px.copyWithin(y * w, other, other + w);
			px.set(row, other);
		}
	}
}

/** What sixteen pixels count for, for 256 places between two of them (Catmull-Rom: exact on the pixels themselves). */
const PLACES = 256;
const CUBIC = (() => {
	const k = new Float32Array((PLACES + 1) * 4);
	for (let i = 0; i <= PLACES; i++) {
		const t = i / PLACES;
		k.set([((2 - t) * t - 1) * t * 0.5, ((3 * t - 5) * t * t + 2) * 0.5, (((4 - 3 * t) * t + 1) * t) * 0.5, ((t - 1) * t * t) * 0.5], i * 4);
	}
	return k;
})();

/** Where a pixel of the new picture comes from: each a number for across, one for down, and where it starts. */
export interface Mapping {
	xx: number;
	xy: number;
	x0: number;
	yx: number;
	yy: number;
	y0: number;
}

/**
 * A new picture of `w` × `h`, each pixel from where `m` says. What falls outside is `under`: a color, or
 * 'none' for see-through. The edge itself is smooth.
 */
export function mapped(p: Pixels, w: number, h: number, m: Mapping, under: string): Pixels {
	const out = blank(w, h);
	const clear = !solid(p);
	const bottom = under === 'none' ? null : rgbOf(under);
	const all = whole(out.data);
	if (bottom) all.fill(((255 << 24) | (bottom[2] << 16) | (bottom[1] << 8) | bottom[0]) >>> 0);
	for (let y = 0; y < h; y++) {
		// Middle of the pixel to middle of the pixel.
		const sx = m.xx * 0.5 + m.xy * (y + 0.5) + m.x0 - 0.5;
		const sy = m.yx * 0.5 + m.yy * (y + 0.5) + m.y0 - 0.5;
		const [from, to] = span(sx, m.xx, -2, p.w + 1, ...span(sy, m.yx, -2, p.h + 1, 0, w));
		if (from >= to) continue;
		// Well inside, all sixteen are there: no need to look.
		const [a, b] = clear ? [to, to] : span(sx, m.xx, 1, p.w - 3, ...span(sy, m.yx, 1, p.h - 3, from, to));
		const o = y * w * 4;
		if (a < b) {
			edge(p, out.data, o, from, a, sx, sy, m, bottom);
			inside(p.data, p.w, out.data, o, a, b, sx, sy, m.xx, m.yx);
			edge(p, out.data, o, b, to, sx, sy, m, bottom);
		} else edge(p, out.data, o, from, to, sx, sy, m, bottom);
	}
	return out;
}

/** Which of `from` to `to` keep `start + i * by` between `min` and `max`. */
function span(start: number, by: number, min: number, max: number, from: number, to: number): [number, number] {
	if (Math.abs(by) < 1e-12) return start >= min && start <= max ? [from, to] : [from, from];
	const [a, b] = [(min - start) / by, (max - start) / by];
	return [Math.max(from, Math.ceil(Math.min(a, b))), Math.min(to, Math.floor(Math.max(a, b)) + 1)];
}

function inside(src: Uint8ClampedArray, sw: number, out: Uint8ClampedArray, o: number, from: number, to: number, x0: number, y0: number, dx: number, dy: number) {
	const k = CUBIC;
	const wide = sw * 4;
	for (let i = from, at = o + from * 4; i < to; i++, at += 4) {
		const x = x0 + i * dx;
		const y = y0 + i * dy;
		const ix = x | 0;
		const iy = y | 0;
		const kx = (((x - ix) * PLACES + 0.5) | 0) * 4;
		const ky = (((y - iy) * PLACES + 0.5) | 0) * 4;
		const a = k[kx];
		const b = k[kx + 1];
		const c = k[kx + 2];
		const d = k[kx + 3];
		const p = k[ky];
		const q = k[ky + 1];
		const r = k[ky + 2];
		const s = k[ky + 3];
		const t0 = ((iy - 1) * sw + ix - 1) * 4;
		const t1 = t0 + wide;
		const t2 = t1 + wide;
		const t3 = t2 + wide;
		out[at] =
			p * (a * src[t0] + b * src[t0 + 4] + c * src[t0 + 8] + d * src[t0 + 12]) +
			q * (a * src[t1] + b * src[t1 + 4] + c * src[t1 + 8] + d * src[t1 + 12]) +
			r * (a * src[t2] + b * src[t2 + 4] + c * src[t2 + 8] + d * src[t2 + 12]) +
			s * (a * src[t3] + b * src[t3 + 4] + c * src[t3 + 8] + d * src[t3 + 12]);
		out[at + 1] =
			p * (a * src[t0 + 1] + b * src[t0 + 5] + c * src[t0 + 9] + d * src[t0 + 13]) +
			q * (a * src[t1 + 1] + b * src[t1 + 5] + c * src[t1 + 9] + d * src[t1 + 13]) +
			r * (a * src[t2 + 1] + b * src[t2 + 5] + c * src[t2 + 9] + d * src[t2 + 13]) +
			s * (a * src[t3 + 1] + b * src[t3 + 5] + c * src[t3 + 9] + d * src[t3 + 13]);
		out[at + 2] =
			p * (a * src[t0 + 2] + b * src[t0 + 6] + c * src[t0 + 10] + d * src[t0 + 14]) +
			q * (a * src[t1 + 2] + b * src[t1 + 6] + c * src[t1 + 10] + d * src[t1 + 14]) +
			r * (a * src[t2 + 2] + b * src[t2 + 6] + c * src[t2 + 10] + d * src[t2 + 14]) +
			s * (a * src[t3 + 2] + b * src[t3 + 6] + c * src[t3 + 10] + d * src[t3 + 14]);
		out[at + 3] = 255;
	}
}

/** The same with care: past the picture's edge there's nothing, and what's see-through has no color to give. */
function edge({ data: src, w: sw, h: sh }: Pixels, out: Uint8ClampedArray, o: number, from: number, to: number, x0: number, y0: number, m: Mapping, bottom: [number, number, number] | null) {
	for (let i = from; i < to; i++) {
		const x = x0 + i * m.xx;
		const y = y0 + i * m.yx;
		const ix = Math.floor(x);
		const iy = Math.floor(y);
		const kx = Math.round((x - ix) * PLACES) * 4;
		const ky = Math.round((y - iy) * PLACES) * 4;
		let [r, g, b, a] = [0, 0, 0, 0];
		for (let j = 0; j < 4; j++) {
			const yy = iy - 1 + j;
			if (yy < 0 || yy >= sh) continue;
			for (let n = 0; n < 4; n++) {
				const xx = ix - 1 + n;
				if (xx < 0 || xx >= sw) continue;
				const s = (yy * sw + xx) * 4;
				const k = CUBIC[kx + n] * CUBIC[ky + j] * src[s + 3];
				r += k * src[s];
				g += k * src[s + 1];
				b += k * src[s + 2];
				a += k;
			}
		}
		if (a < 0.5) continue;
		const at = o + i * 4;
		const part = Math.min(1, a / 255);
		if (bottom) {
			out[at] = bottom[0] + (r / a - bottom[0]) * part;
			out[at + 1] = bottom[1] + (g / a - bottom[1]) * part;
			out[at + 2] = bottom[2] + (b / a - bottom[2]) * part;
		} else {
			out[at] = r / a;
			out[at + 1] = g / a;
			out[at + 2] = b / a;
			out[at + 3] = a;
		}
	}
}

/** Nine numbers for where a pixel comes from when the picture is seen at a slant: the last three are what it's divided by. */
export type Slant = [number, number, number, number, number, number, number, number, number];
export interface Spot {
	x: number;
	y: number;
}

/** What takes the corners of a `w` × `h` picture to these four places (Heckbert): top left, top right, bottom right, bottom left. */
export function slantTo([a, b, c, d]: Spot[], w: number, h: number): Slant {
	const [sx, sy] = [a.x - b.x + c.x - d.x, a.y - b.y + c.y - d.y];
	const [dx1, dx2, dy1, dy2] = [b.x - c.x, d.x - c.x, b.y - c.y, d.y - c.y];
	const all = dx1 * dy2 - dx2 * dy1;
	const g = (sx * dy2 - dx2 * sy) / all;
	const k = (dx1 * sy - sx * dy1) / all;
	return [(b.x - a.x + g * b.x) / w, (d.x - a.x + k * d.x) / h, a.x, (b.y - a.y + g * b.y) / w, (d.y - a.y + k * d.y) / h, a.y, g / w, k / h, 1];
}

/** A new picture of `w` × `h`, seen straight on. Its edge goes on as it ends. */
export function straightened({ data: src, w: sw, h: sh }: Pixels, w: number, h: number, m: Slant): Pixels {
	const out = blank(w, h);
	const to = out.data;
	const ks = new Float64Array(4);
	const [rows, cols] = [new Int32Array(4), new Int32Array(4)];
	for (let y = 0, o = 0; y < h; y++) {
		for (let x = 0; x < w; x++, o += 4) {
			const under = m[6] * (x + 0.5) + m[7] * (y + 0.5) + m[8];
			const fx = (m[0] * (x + 0.5) + m[1] * (y + 0.5) + m[2]) / under - 0.5;
			const fy = (m[3] * (x + 0.5) + m[4] * (y + 0.5) + m[5]) / under - 0.5;
			const ix = Math.floor(fx);
			const iy = Math.floor(fy);
			const kx = Math.round((fx - ix) * PLACES) * 4;
			const ky = Math.round((fy - iy) * PLACES) * 4;
			for (let i = 0; i < 4; i++) {
				cols[i] = Math.max(0, Math.min(sw - 1, ix - 1 + i)) * 4;
				rows[i] = Math.max(0, Math.min(sh - 1, iy - 1 + i)) * sw * 4;
				ks[i] = CUBIC[kx + i];
			}
			let r = 0;
			let g = 0;
			let b = 0;
			let a = 0;
			for (let j = 0; j < 4; j++) {
				const row = rows[j];
				const k = CUBIC[ky + j];
				for (let i = 0; i < 4; i++) {
					const s = row + cols[i];
					const by = k * ks[i] * src[s + 3];
					r += by * src[s];
					g += by * src[s + 1];
					b += by * src[s + 2];
					a += by;
				}
			}
			if (a < 0.5) continue;
			to[o] = r / a;
			to[o + 1] = g / a;
			to[o + 2] = b / a;
			to[o + 3] = a;
		}
	}
	return out;
}
