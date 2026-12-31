/** Limits what an action did to a part of the picture: outside it, `after` gets back what was `before`. */
import type { Area } from '../stack.ts';
import type { Pixels } from './pixels.ts';

export function within(before: Pixels, after: Pixels, area: Area): void {
	const { w, h } = after;
	const [left, top, wide, high] = [area.x * w, area.y * h, area.w * w, area.h * h];
	const [cx, cy, rx, ry] = [left + wide / 2, top + high / 2, wide / 2, high / 2];
	const short = Math.min(rx, ry);
	/** The edge fades over this many pixels, inwards. One at least, so it isn't jagged. */
	const fade = Math.max(1, area.soft * short);
	const oval = area.shape === 'oval';
	for (let y = 0; y < h; y++) {
		const dy = Math.abs(y + 0.5 - cy);
		const row = y * w * 4;
		for (let x = 0, i = row; x < w; x++, i += 4) {
			const dx = Math.abs(x + 0.5 - cx);
			// How many pixels inside the edge this is, about.
			const deep = oval ? (1 - Math.sqrt((dx / rx) ** 2 + (dy / ry) ** 2)) * short : Math.min(rx - dx, ry - dy);
			let k = deep <= 0 ? 0 : deep >= fade ? 1 : deep / fade;
			k = k * k * (3 - 2 * k);
			if (area.outside) k = 1 - k;
			if (k === 1) continue;
			mix(before.data, after.data, i, k);
		}
	}
}
function mix(a: Uint8ClampedArray, b: Uint8ClampedArray, i: number, k: number) {
	if (k === 0) {
		b[i] = a[i];
		b[i + 1] = a[i + 1];
		b[i + 2] = a[i + 2];
		b[i + 3] = a[i + 3];
		return;
	}
	const [from, to] = [a[i + 3] * (1 - k), b[i + 3] * k];
	const all = from + to || 1;
	b[i] = (a[i] * from + b[i] * to) / all;
	b[i + 1] = (a[i + 1] * from + b[i + 1] * to) / all;
	b[i + 2] = (a[i + 2] * from + b[i + 2] * to) / all;
	b[i + 3] = from + to;
}
