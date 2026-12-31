import test from 'node:test';
import assert from 'node:assert/strict';
import { startValues, type Picture } from '../action.ts';
import { blank } from '../pixels/pixels.ts';
import { replace } from './replace.ts';

const [W, H] = [120, 80];
/** A disc on a background, its edge as smooth as anything drawn. `shade`: how light the disc is, from left to right. */
function disc(on: number[], of: number[], shade = (_x: number) => 1): Picture {
	const p = blank(W, H);
	for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
		const k = Math.min(1, Math.max(0, 30.5 - Math.hypot(x + 0.5 - 60, y + 0.5 - 40)));
		p.data.set([...on.map((c, i) => c + (of[i] * shade(x) - c) * k), 255], (y * W + x) * 4);
	}
	return { ...p, fullW: W, fullH: H };
}
const run = (p: Picture, v: object) => replace.run(p, { ...startValues(replace), ...v } as never) as Picture;
const at = (p: Picture, x: number, y: number) => [...p.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)];
const near = (a: number[], b: number[], by: number) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= by), `${a} is not ${b}`);
const [WHITE, RED] = [[255, 255, 255], [200, 30, 60]];

test('a white background goes, and leaves no white rim', () => {
	const p = run(disc(WHITE, RED), { from: '#ffffff', to: 'none' });
	assert.equal(at(p, 3, 3)[3], 0);
	near(at(p, 60, 40), [...RED, 255], 0);
	let soft = 0;
	for (let i = 0; i < p.data.length; i += 4) {
		if (p.data[i + 3] < 8) continue;
		// Whatever is left of the edge is the disc's own color.
		near([...p.data.subarray(i, i + 3)], RED, 6);
		if (p.data[i + 3] < 250) soft++;
	}
	assert.ok(soft > 60, `${soft} soft pixels`);
});

test('a logo gets another color, edges and all', () => {
	const p = run(disc(WHITE, RED), { from: '#c81e3c', to: '#1d50c8', shading: 'flat' });
	const wanted = disc(WHITE, [29, 80, 200]);
	const worst = p.data.reduce((most, v, i) => Math.max(most, Math.abs(v - wanted.data[i])), 0);
	assert.ok(worst <= 8, `off by ${worst}`);
});

test('folds and shadows stay when a shirt gets another color', () => {
	const shirt = () => disc([120, 120, 120], [210, 40, 50], (x) => 0.55 + 0.45 * Math.abs(Math.sin(x / 6)));
	const was = shirt();
	const p = run(shirt(), { from: '#b8232c', to: '#2f6fd0', close: 45 });
	near(at(p, 5, 5), [120, 120, 120, 255], 0);
	const light = (c: number[]) => c[0] * 0.21 + c[1] * 0.72 + c[2] * 0.07;
	const seen = Array.from({ length: 50 }, (_, i) => [at(was, 35 + i, 40), at(p, 35 + i, 40)]);
	for (const [, now] of seen) assert.ok(now[2] > now[0] + 25, `still red: ${now}`);
	// Lighter where it was lighter.
	for (let i = 1; i < seen.length; i++) {
		const [before, after] = [0, 1].map((k) => light(seen[i][k]) - light(seen[i - 1][k]));
		assert.ok(Math.abs(before) < 2 || Math.abs(after) < 1 || before > 0 === after > 0, `at ${i}: ${before}, ${after}`);
	}
	const all = seen.map(([, now]) => light(now));
	assert.ok(Math.max(...all) - Math.min(...all) > 30);
});

test('only what is joined to the spot, if that is what is wanted', () => {
	// White in the middle of the disc, like the hole in an O.
	const ring = disc(WHITE, [20, 20, 20]);
	for (let y = 32; y < 48; y++) for (let x = 52; x < 68; x++) ring.data.set([...WHITE, 255], (y * W + x) * 4);
	const clear = (p: Picture) => [at(p, 2, 2)[3], at(p, 60, 40)[3]];
	assert.deepEqual(clear(run({ ...ring, data: ring.data.slice() }, { from: '#ffffff', to: 'none', where: 'joined', spot: { x: 0, y: 0 } })), [0, 255]);
	assert.deepEqual(clear(run(ring, { from: '#ffffff', to: 'none', where: 'all' })), [0, 0]);
});

test('it starts with the background where there is one, and says when a color is not there', () => {
	const start = startValues(replace) as never;
	assert.deepEqual(replace.begin!(disc([240, 240, 235], RED), start), { from: '#f0f0eb', to: 'none', where: 'joined', spot: { x: 0, y: 0 } });
	assert.equal(run(disc(WHITE, RED), { from: '#00ff00', to: 'none' }).note, 'Nothing in it is that color');
});
