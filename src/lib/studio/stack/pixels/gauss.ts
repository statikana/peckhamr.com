/**
 * Gaussian blur, in about the same time for every radius. A wide one is worked out on a smaller copy:
 * nothing is lost there that it wouldn't wipe out anyway. Averaging the pixels down and spreading them out
 * again both blur too, by a known amount, so that's taken off what's left to do in between.
 *
 * The loops are written out per color, not over colors: that's several times faster.
 */
import { load, store, type Line } from './lines.ts';
import { averaged, solid, type Pixels } from './pixels.ts';

/** Blurs in place. `sigma` in pixels, as in CSS and most editors. */
export function gauss(p: Pixels, sigma: number): void {
	if (!(sigma > 0.05)) return;
	const by = sigma < 1.4 ? 1 : 2 ** Math.max(1, Math.floor(Math.log2(sigma)));
	if (by === 1 || Math.min(p.w, p.h) < by * 4) return closeBy(p, Math.min(sigma, 2));
	const small = averaged(p, by);
	closeBy(small, Math.sqrt((sigma * sigma - (by * by - 1) / 12) / (by * by) - 1 / 3));
	spread(small, p, by);
}

/** By the pixels around each one: up to 6 to every side, which is enough for a sigma of 2. */
function closeBy(p: Pixels, sigma: number) {
	const { data, w, h } = p;
	const clear = !solid(p);
	const r = Math.min(6, Math.ceil(sigma * 3));
	const weights = Array.from({ length: 7 }, (_, i) => (i <= r ? Math.exp((-i * i) / (2 * sigma * sigma)) : 0));
	const all = weights.reduce((sum, v, i) => sum + (i ? 2 * v : v), 0);
	const k = Float64Array.from(weights, (v) => v / all);
	const n = w * 4;
	const line = new Float32Array(n + 48);
	const across = (y: number, to: Float32Array) => {
		load(data, y * n, line, 24, w, clear);
		for (let i = 0; i < 24; i++) {
			line[i] = line[24 + (i % 4)];
			line[24 + n + i] = line[20 + n + (i % 4)];
		}
		(r <= 3 ? sideways3 : sideways6)(line, to, n, k);
	};
	// The rows around the one that's being made, going round. A row is written once nothing needs it any more.
	const ring = Array.from({ length: 2 * r + 1 }, () => new Float32Array(n));
	const row = (y: number) => ring[Math.max(0, Math.min(h - 1, y)) % ring.length];
	for (let y = 0; y <= Math.min(r, h - 1); y++) across(y, row(y));
	const out = new Float32Array(n);
	for (let y = 0; y < h; y++) {
		if (y && y + r < h) across(y + r, row(y + r));
		const near = (i: number) => row(y + Math.max(-r, Math.min(r, i)));
		if (r <= 3) down3(out, n, k, near(0), near(-1), near(1), near(-2), near(2), near(-3), near(3));
		else down6(out, n, k, near(0), near(-1), near(1), near(-2), near(2), near(-3), near(3), near(-4), near(4), near(-5), near(5), near(-6), near(6));
		store(out, data, y * n, w, clear);
	}
}
function sideways3(a: Line, to: Line, n: number, k: Float64Array) {
	const [k0, k1, k2, k3] = k;
	for (let i = 0, m = 24; i < n; i++, m++) to[i] = k0 * a[m] + k1 * (a[m - 4] + a[m + 4]) + k2 * (a[m - 8] + a[m + 8]) + k3 * (a[m - 12] + a[m + 12]);
}
function sideways6(a: Line, to: Line, n: number, k: Float64Array) {
	const [k0, k1, k2, k3, k4, k5, k6] = k;
	for (let i = 0, m = 24; i < n; i++, m++) to[i] = k0 * a[m] + k1 * (a[m - 4] + a[m + 4]) + k2 * (a[m - 8] + a[m + 8]) + k3 * (a[m - 12] + a[m + 12]) + k4 * (a[m - 16] + a[m + 16]) + k5 * (a[m - 20] + a[m + 20]) + k6 * (a[m - 24] + a[m + 24]);
}
function down3(to: Line, n: number, k: Float64Array, m: Line, a1: Line, b1: Line, a2: Line, b2: Line, a3: Line, b3: Line) {
	const [k0, k1, k2, k3] = k;
	for (let i = 0; i < n; i++) to[i] = k0 * m[i] + k1 * (a1[i] + b1[i]) + k2 * (a2[i] + b2[i]) + k3 * (a3[i] + b3[i]);
}
function down6(to: Line, n: number, k: Float64Array, m: Line, a1: Line, b1: Line, a2: Line, b2: Line, a3: Line, b3: Line, a4: Line, b4: Line, a5: Line, b5: Line, a6: Line, b6: Line) {
	const [k0, k1, k2, k3, k4, k5, k6] = k;
	for (let i = 0; i < n; i++) to[i] = k0 * m[i] + k1 * (a1[i] + b1[i]) + k2 * (a2[i] + b2[i]) + k3 * (a3[i] + b3[i]) + k4 * (a4[i] + b4[i]) + k5 * (a5[i] + b5[i]) + k6 * (a6[i] + b6[i]);
}

/** The smaller copy over the whole of `p`, through a cubic B-spline: it's nearly a Gaussian itself, so no grid shows. */
function spread(small: Pixels, { data, w, h }: Pixels, by: number) {
	const clear = !solid(small);
	const n = small.w * 4;
	const first = (i: number) => Math.floor((i + 0.5) / by - 0.5) - 1;
	/** What the four around each place count for. */
	const parts = (length: number) => {
		const k = new Float32Array(length * 4);
		for (let i = 0; i < length; i++) {
			const t = ((i + 0.5) / by + 0.5) % 1;
			k.set([(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6], i * 4);
		}
		return k;
	};
	const at = Int32Array.from({ length: w }, (_, x) => 8 + first(x) * 4);
	const [across, down] = [parts(w), parts(by)];
	const kept = Array.from({ length: 5 }, () => ({ y: -1, row: new Float32Array(n) }));
	const row = (y: number) => {
		const from = Math.max(0, Math.min(small.h - 1, y));
		const it = kept[from % 5];
		if (it.y !== from) load(small.data, (it.y = from) * n, it.row, 0, small.w, clear);
		return it.row;
	};
	const line = new Float32Array(n + 16);
	const out = new Float32Array(w * 4);
	for (let y = 0; y < h; y++) {
		const top = first(y);
		four(line, n, down, (y % by) * 4, row(top), row(top + 1), row(top + 2), row(top + 3));
		for (let i = 0; i < 8; i++) {
			line[i] = line[8 + (i % 4)];
			line[8 + n + i] = line[4 + n + (i % 4)];
		}
		between(line, out, at, across, w);
		store(out, data, y * w * 4, w, clear);
	}
}
function four(to: Line, n: number, k: Line, at: number, a: Line, b: Line, c: Line, d: Line) {
	const [ka, kb, kc, kd] = [k[at], k[at + 1], k[at + 2], k[at + 3]];
	for (let i = 0; i < n; i++) to[8 + i] = ka * a[i] + kb * b[i] + kc * c[i] + kd * d[i];
}
function between(a: Line, to: Line, at: Int32Array, k: Line, w: number) {
	for (let x = 0, o = 0; x < w; x++, o += 4) {
		const i = at[x];
		const k0 = k[o];
		const k1 = k[o + 1];
		const k2 = k[o + 2];
		const k3 = k[o + 3];
		to[o] = k0 * a[i] + k1 * a[i + 4] + k2 * a[i + 8] + k3 * a[i + 12];
		to[o + 1] = k0 * a[i + 1] + k1 * a[i + 5] + k2 * a[i + 9] + k3 * a[i + 13];
		to[o + 2] = k0 * a[i + 2] + k1 * a[i + 6] + k2 * a[i + 10] + k3 * a[i + 14];
		to[o + 3] = k0 * a[i + 3] + k1 * a[i + 7] + k2 * a[i + 11] + k3 * a[i + 15];
	}
}
