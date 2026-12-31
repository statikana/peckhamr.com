import test from 'node:test';
import assert from 'node:assert/strict';
import { gauss } from './gauss.ts';
import { averaged, blank, fillUnder, solid, type Pixels } from './pixels.ts';
import { resized } from './resize.ts';
import { mapped, mirror, quarter } from './turn.ts';
import { within } from './within.ts';

/** Every pixel another color, from a small sum: the same every time. */
export function pattern(w: number, h: number): Pixels {
	const p = blank(w, h);
	for (let i = 0; i < p.data.length; i++) p.data[i] = i % 4 === 3 ? 255 : (i * 7919 + (i >> 5) * 104729) % 256;
	return p;
}
const copy = (p: Pixels): Pixels => ({ ...p, data: p.data.slice() });
const flat = (w: number, h: number, ...rgba: number[]) => {
	const p = blank(w, h);
	for (let i = 0; i < p.data.length; i++) p.data[i] = rgba[i % 4];
	return p;
};
const near = (a: Pixels, b: Pixels, by: number, what = '') => {
	assert.deepEqual([a.w, a.h], [b.w, b.h]);
	const worst = a.data.reduce((most, v, i) => Math.max(most, Math.abs(v - b.data[i])), 0);
	assert.ok(worst <= by, `${what} off by ${worst}`);
};

test('blur is close to a real Gaussian, at the edges too', () => {
	const [w, h] = [160, 90];
	const start = blank(w, h);
	for (let i = 0; i < w * h; i++) start.data.set([i % w > 60 && i % w < 110 ? 255 : 0, i < (w * h) / 2 ? 200 : 40, 90, 255], i * 4);
	for (const sigma of [0.4, 1, 1.9, 3, 5.5, 9]) {
		const real = slow(start, sigma);
		const fast = copy(start);
		gauss(fast, sigma);
		// The rows and columns that differ most are right on a hard edge.
		near(fast, real, sigma < 1.4 ? 1 : 16, `sigma ${sigma}`);
		const mean = fast.data.reduce((sum, v, i) => sum + Math.abs(v - real.data[i]), 0) / fast.data.length;
		assert.ok(mean < 0.6, `sigma ${sigma}: ${mean} on average`);
	}
});
/** As it's defined. */
function slow({ data, w, h }: Pixels, sigma: number): Pixels {
	const r = Math.ceil(sigma * 4);
	const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma ** 2)));
	const all = k.reduce((a, b) => a + b);
	const pass = (from: ArrayLike<number>, across: boolean) => {
		const to = new Float64Array(from.length);
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) {
			let sum = 0;
			for (let i = -r; i <= r; i++) {
				const [sx, sy] = across ? [Math.max(0, Math.min(w - 1, x + i)), y] : [x, Math.max(0, Math.min(h - 1, y + i))];
				sum += k[i + r] * from[(sy * w + sx) * 4 + c];
			}
			to[(y * w + x) * 4 + c] = sum / all;
		}
		return to;
	};
	return { data: new Uint8ClampedArray(pass(pass(data, true), false)), w, h };
}

test('what is hidden in see-through parts does not bleed into the rest', () => {
	const p = flat(60, 40, 255, 0, 0, 0);
	for (let i = 0; i < p.data.length; i += 4) if ((i / 4) % 60 > 29) p.data.set([0, 0, 255, 255], i);
	const turned = mapped(copy(p), 60, 40, { xx: 0.98, xy: 0.17, x0: 0, yx: -0.17, yy: 0.98, y0: 5 }, 'none');
	const blurred = copy(p);
	gauss(blurred, 3);
	for (const it of [blurred, resized(copy(p), 23, 17), averaged(p, 7), turned]) {
		for (let i = 0; i < it.data.length; i += 4) if (it.data[i + 3] > 8) assert.ok(it.data[i] < 3 && it.data[i + 2] > 250, `${it.data.slice(i, i + 4)}`);
	}
});

test('quarter turns and mirroring lose nothing', () => {
	const p = pattern(70, 41);
	assert.deepEqual(quarter(quarter(copy(p), 90), 270), p);
	assert.deepEqual(quarter(quarter(copy(p), 90), 90), quarter(copy(p), 180));
	assert.deepEqual(quarter(copy(p), -90), quarter(copy(p), 270));
	// The corner at the top left goes to the top right.
	const [turned, w] = [quarter(copy(p), 90), 41];
	assert.deepEqual([...turned.data.slice((w - 1) * 4, w * 4)], [...p.data.slice(0, 4)]);
	const twice = copy(p);
	for (const how of ['sideways', 'upside down', 'sideways', 'upside down'] as const) mirror(twice, how);
	assert.deepEqual(twice, p);
	const both = copy(p);
	mirror(both, 'sideways');
	mirror(both, 'upside down');
	assert.deepEqual(both, quarter(copy(p), 180));
});

test('another size keeps the colors, and flat stays flat', () => {
	for (const [w, h] of [[31, 20], [300, 170], [5, 3], [1, 1]]) near(resized(flat(97, 61, 12, 200, 77, 255), w, h), flat(w, h, 12, 200, 77, 255), 1);
	const mean = (p: Pixels) => p.data.reduce((a, b) => a + b, 0) / p.data.length;
	const p = pattern(200, 120);
	assert.ok(Math.abs(mean(resized(copy(p), 60, 36)) - mean(p)) < 1.5);
	assert.equal(resized(p, 200, 120), p);
});

test('a part has a soft edge, and the rest is untouched', () => {
	const [was, now] = [flat(100, 80, 0, 0, 0, 255), flat(100, 80, 200, 200, 200, 255)];
	const at = (p: Pixels, x: number, y: number) => p.data[(y * 100 + x) * 4];
	const area = { shape: 'oval' as const, x: 0.2, y: 0.25, w: 0.6, h: 0.5, soft: 0.5, outside: false };
	const inside = copy(now);
	within(was, inside, area);
	assert.deepEqual([at(inside, 50, 40), at(inside, 5, 5), at(inside, 21, 21)], [200, 0, 0]);
	assert.ok(at(inside, 25, 40) > 0 && at(inside, 25, 40) < 200);
	const outside = copy(now);
	within(was, outside, { ...area, outside: true });
	for (let i = 0; i < inside.data.length; i += 4) assert.ok(Math.abs(inside.data[i] + outside.data[i] - 200) <= 1);
});

test('see-through can be filled', () => {
	const p = flat(2, 2, 255, 0, 0, 128);
	assert.equal(solid(p), false);
	fillUnder(p, '#0000ff');
	assert.equal(solid(p), true);
	assert.deepEqual([...p.data.slice(0, 4)], [128, 0, 127, 255]);
});
