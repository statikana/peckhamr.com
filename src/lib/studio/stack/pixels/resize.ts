/**
 * Another size. Every new pixel is worked out from all the old ones it covers (Lanczos), so nothing
 * flickers or goes missing when it gets smaller, and it stays sharp.
 */
import { load, store, type Line } from './lines.ts';
import { averaged, blank, solid, type Pixels } from './pixels.ts';

export function resized(p: Pixels, w: number, h: number): Pixels {
	if (w === p.w && h === p.h) return p;
	// Much smaller: in whole steps first, which is a lot quicker and looks the same.
	const by = Math.floor(Math.min(p.w / w, p.h / h) / 2.5);
	if (by >= 2) return resized(averaged(p, by), w, h);
	const clear = !solid(p);
	const [across, down] = [weigh(p.w, w), weigh(p.h, h)];
	const n = w * 4;
	const out = blank(w, h);
	const from = new Float32Array(p.w * 4);
	// The rows that the next one is made of, going round. Going down, each is only made once.
	const rows = Array.from({ length: down.taps }, () => ({ y: -1, row: new Float32Array(n) }));
	const row = (y: number) => {
		const it = rows[y % down.taps];
		if (it.y !== y) {
			load(p.data, y * p.w * 4, from, 0, p.w, clear);
			sideways(from, it.row, w, across);
			it.y = y;
		}
		return it.row;
	};
	const line = new Float32Array(n);
	for (let y = 0; y < h; y++) {
		line.fill(0);
		for (let i = 0; i < down.taps; i++) {
			const k = down.k[y * down.taps + i];
			if (k) add(line, row(down.first[y] + i), k, n);
		}
		store(line, out.data, y * n, w, clear);
	}
	return out;
}

interface Weights {
	/** Old pixels each new one is made of. */
	taps: number;
	first: Int32Array;
	k: Float32Array;
}
function weigh(from: number, to: number): Weights {
	const ratio = from / to;
	const wide = Math.max(1, ratio);
	const taps = Math.min(from, Math.ceil(wide * 6) + 1);
	const first = new Int32Array(to);
	const k = new Float32Array(to * taps);
	for (let i = 0; i < to; i++) {
		const middle = (i + 0.5) * ratio - 0.5;
		const start = Math.max(0, Math.min(from - taps, Math.ceil(middle - wide * 3)));
		first[i] = start;
		let all = 0;
		for (let j = 0; j < taps; j++) all += k[i * taps + j] = lanczos((start + j - middle) / wide);
		for (let j = 0; j < taps; j++) k[i * taps + j] /= all;
	}
	return { taps, first, k };
}
function lanczos(x: number): number {
	if (Math.abs(x) < 1e-6) return 1;
	if (Math.abs(x) >= 3) return 0;
	const a = Math.PI * x;
	return (3 * Math.sin(a) * Math.sin(a / 3)) / (a * a);
}

function sideways(from: Line, to: Line, w: number, { taps, first, k }: Weights) {
	for (let x = 0, o = 0, at = 0; x < w; x++, o += 4) {
		let [r, g, b, a] = [0, 0, 0, 0];
		for (let i = 0, s = first[x] * 4; i < taps; i++, s += 4, at++) {
			const by = k[at];
			r += by * from[s];
			g += by * from[s + 1];
			b += by * from[s + 2];
			a += by * from[s + 3];
		}
		to[o] = r;
		to[o + 1] = g;
		to[o + 2] = b;
		to[o + 3] = a;
	}
}
function add(to: Line, row: Line, k: number, n: number) {
	for (let i = 0; i < n; i++) to[i] += row[i] * k;
}

/** Not longer than this on either side. */
export function atMost<P extends Pixels>(p: P, longest: number): Pixels {
	const k = longest / Math.max(p.w, p.h);
	return k >= 1 ? p : resized(p, Math.max(1, Math.round(p.w * k)), Math.max(1, Math.round(p.h * k)));
}
