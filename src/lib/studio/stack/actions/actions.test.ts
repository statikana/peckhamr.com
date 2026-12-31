/** What has to hold for every action. One that's added is tested here without a line of its own. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { CannotDo, cleanValues, scaleOf, startValues, type Picture, type PictureAction, type Values } from '../action.ts';
import { averaged, blank } from '../pixels/pixels.ts';
import { byId, PICTURE_ACTIONS } from './index.ts';

/** Something like a photo: a sky, a sun, a dark hill, and fine lines. */
export function scene(w: number, h: number): Picture {
	const p = blank(w, h);
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
		const [u, v] = [x / w, y / h];
		const sun = Math.hypot(u - 0.7, v - 0.3) < 0.12;
		const hill = v > 0.6 + 0.1 * Math.sin(u * 9);
		const line = hill && Math.floor(u * 60) % 4 === 0;
		p.data.set(sun ? [250, 214, 90, 255] : line ? [150, 120, 60, 255] : hill ? [40, 84, 50, 255] : [90 + 90 * v, 140 + 60 * v, 225, 255], (y * w + x) * 4);
	}
	return { ...p, fullW: w, fullH: h };
}
const copy = (p: Picture): Picture => ({ ...p, data: p.data.slice() });
/** What it's set to when it's added to this picture. */
const values = (a: PictureAction, p: Picture): Values => {
	const start = startValues(a);
	return { ...start, ...a.begin?.(copy(p), start) };
};
const FULL = scene(360, 240);

test('each has a name of its own, and says what it does', () => {
	assert.equal(byId.size, PICTURE_ACTIONS.length);
	for (const a of PICTURE_ACTIONS) {
		assert.match(a.id, /^[a-z-]+$/);
		assert.ok(a.name && a.words && a.icon.startsWith('M'), a.id);
		assert.ok(a.says(values(a, FULL)), a.id);
	}
});

test('what each starts with is within its limits', () => {
	for (const a of PICTURE_ACTIONS) for (const v of [startValues(a), values(a, FULL)]) assert.deepEqual(cleanValues(a, v), v, a.id);
});

test('each does something visible as soon as it is added', async () => {
	for (const a of PICTURE_ACTIONS.filter((a) => !a.quiet && !a.empty)) {
		const out = await a.run(copy(FULL), values(a, FULL));
		const same = out.w === FULL.w && out.h === FULL.h && out.data.every((v, i) => Math.abs(v - FULL.data[i]) < 3);
		assert.ok(!same, a.id);
	}
});

test('the size it says is the size it gives', async () => {
	for (const a of PICTURE_ACTIONS) {
		const v = values(a, FULL);
		const out = await a.run(copy(FULL), v);
		if (a.size) assert.deepEqual([out.fullW, out.fullH], a.size(v, FULL.w, FULL.h), a.id);
		assert.equal(out.data.length, out.w * out.h * 4, a.id);
		assert.ok(scaleOf(out) <= 1 && Math.abs(out.w / out.fullW - 1) < 0.02, `${a.id}: ${out.w} of ${out.fullW}`);
		if (a.area) assert.deepEqual([out.w, out.h], [FULL.w, FULL.h], `${a.id} can be limited to a part, so it has to leave the size alone`);
	}
});

test('the small copy on the stage looks like the finished picture', async () => {
	const small: Picture = { ...averaged(FULL, 3), fullW: FULL.w, fullH: FULL.h };
	for (const a of PICTURE_ACTIONS.filter((a) => !a.random)) {
		const v = values(a, FULL);
		const [real, look] = [await a.run(copy(FULL), v), await a.run(copy(small), v)];
		assert.deepEqual([look.fullW, look.fullH], [real.fullW, real.fullH], a.id);
		const fair = averaged(real, Math.round(real.w / look.w));
		const [w, h] = [Math.min(fair.w, look.w), Math.min(fair.h, look.h)];
		let off = 0;
		for (let y = 0; y < h; y++) for (let x = 0; x < w * 4; x++) off += Math.abs(fair.data[y * fair.w * 4 + x] - look.data[y * look.w * 4 + x]);
		off /= w * h * 4;
		assert.ok(off < 7, `${a.id}: ${off.toFixed(1)} apart on average`);
	}
});

test('each can take a picture that is tiny, or see-through', async () => {
	for (const a of PICTURE_ACTIONS) {
		for (const p of [scene(1, 1), scene(3, 2), scene(1, 40), { ...blank(20, 10), fullW: 20, fullH: 10 }]) {
			try {
				const out = await a.run(p, values(a, p));
				assert.ok(out.w >= 1 && out.h >= 1 && out.data.length === out.w * out.h * 4, a.id);
			} catch (err) {
				assert.ok(err instanceof CannotDo, `${a.id}: ${err}`);
			}
		}
	}
});
