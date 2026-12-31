/**
 * One color for another, or for nothing. Colors are compared the way eyes do (OKLab). It's in three parts:
 * how much each pixel is of that color, where one runs into something else, and what comes instead.
 */
import { choice, color, number, own, pictureAction, yes, type Picture } from '../action.ts';
import { fromLab, toLab } from '../pixels/lab.ts';
import { hexOf, rgbOf, whole } from '../pixels/pixels.ts';
import type { Spot } from '../pixels/turn.ts';

const cleanSpot = (raw: unknown): Spot | null => {
	const s = raw as Partial<Spot> | null;
	const fine = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1;
	return s && fine(s.x) && fine(s.y) ? { x: s.x, y: s.y } : null;
};

export const replace = pictureAction({
	id: 'replace',
	name: 'Replace a color',
	group: 'Light and color',
	icon: 'M9.5 4 16 10.5l-6 6a2 2 0 0 1-2.8 0l-3.7-3.7a2 2 0 0 1 0-2.8zM7 4.5 9.5 7M4 12.5h10M18.5 14c1.3 1.7 2 2.8 2 3.8a2 2 0 0 1-4 0c0-1 .7-2.1 2-3.8z',
	words: 'swap change remove background color transparent see-through recolor paint bucket white logo shirt car chroma key green screen cut out',
	area: true,
	values: {
		from: color('This color', '#ffffff', { spot: 'spot' }),
		to: color('Instead', 'none', { clear: true }),
		close: number('How far from it still counts', 20, { min: 1, max: 100, step: 2, usual: [[8, 'Just this'], [20, 'About this'], [35, 'Much like it'], [60, 'Anything like it']] }),
		shading: choice('Light and shadow', 'keep', { keep: 'Keep them', flat: 'One flat color' }, { when: (v) => v.to !== 'none' }),
		where: choice('How much of it', 'all', { all: 'All of it', joined: 'Only what’s joined to the spot' }),
		edges: yes('Soft edges', true),
		spot: own<Spot | null>(null, cleanSpot)
	},
	says: (v) => (v.to === 'none' ? `Take out ${v.from}` : `Replace ${v.from} with ${v.to}`),
	begin(p) {
		const edge = alongEdge(p);
		// The same all along the edge: that's a background.
		if (edge) return { from: edge, to: 'none', where: 'joined' as const, spot: { x: 0, y: 0 } };
		return { from: strongest(p), to: '#78dce8', close: 35 };
	},
	run(p, v) {
		const { data, w, h } = p;
		const part = alike(p, v.from, v.close, v.to !== 'none' && v.shading === 'keep');
		if (v.where === 'joined') joined(part, w, h, v.spot ?? { x: 0, y: 0 });
		if (!part.some((k) => k > 127)) return { ...p, note: 'Nothing in it is that color' };
		const old = rgbOf(v.from);
		const now = v.to === 'none' ? null : rgbOf(v.to);
		if (v.edges) unmix(data, part, w, h, old, now);
		if (now && v.shading === 'keep') recolor(data, part, old, now);
		else for (let i = 0, at = 0; i < part.length; i++, at += 4) {
			const k = part[i] / 255;
			if (!k) continue;
			if (!now) data[at + 3] *= 1 - k;
			else for (let c = 0; c < 3; c++) data[at + c] += (now[c] - data[at + c]) * k;
		}
		return p;
	}
});

/** How much each pixel is of that color: 0 to 255. */
function alike(p: Picture, hex: string, close: number, shaded: boolean): Uint8Array {
	const px = whole(p.data);
	const part = new Uint8Array(px.length);
	const [t, it] = [new Float64Array(3), new Float64Array(3)];
	toLab(...rgbOf(hex), t);
	const [L, A, B] = t;
	const strong = Math.hypot(A, B);
	const colorful = Math.min(1, strong / 0.09);
	// In its folds a shirt is darker, and still the same shirt: lightness says less about something colorful.
	const byLight = 1 - (shaded ? 0.72 : 0.3) * colorful;
	// Never as far as gray, or a red shirt takes the wall behind it along.
	const reach = Math.min(0.0035 * close + 0.00004 * close * close, strong > 0.04 ? 0.7 * strong : 1);
	const soft = reach * 0.35;
	// The same colors come up again and again, so what was worked out is kept: a color, and its answer.
	const [known, answers] = [new Int32Array(1 << 16).fill(-1), new Uint8Array(1 << 16)];
	for (let i = 0; i < px.length; i++) {
		const c = px[i] & 0xffffff;
		const slot = (c ^ (c >> 7)) & 0xffff;
		if (known[slot] !== c) {
			known[slot] = c;
			toLab(c & 255, (c >> 8) & 255, c >> 16, it);
			// A color gets weaker as it gets darker, by as much. That's undone before comparing.
			const k = shaded ? Math.min(1.8, Math.max(0.7, L / Math.max(0.2, it[0]))) : 1;
			const d = Math.sqrt((byLight * (it[0] - L)) ** 2 + (it[1] * k - A) ** 2 + (it[2] * k - B) ** 2);
			answers[slot] = d <= reach ? 255 : d >= reach + soft ? 0 : Math.round(255 * (1 - (d - reach) / soft));
		}
		part[i] = px[i] >>> 24 ? answers[slot] : 0;
	}
	return part;
}

/** Leaves only what hangs together with the spot. */
function joined(part: Uint8Array, w: number, h: number, spot: Spot) {
	const seen = new Uint8Array(part.length);
	const next = [Math.min(h - 1, Math.floor(spot.y * h)) * w + Math.min(w - 1, Math.floor(spot.x * w))];
	while (next.length) {
		const i = next.pop()!;
		if (seen[i] || !part[i]) continue;
		// The whole row at once, then what's above and below it.
		const row = i - (i % w);
		let from = i;
		let to = i;
		while (from > row && part[from - 1] && !seen[from - 1]) from--;
		while (to < row + w - 1 && part[to + 1] && !seen[to + 1]) to++;
		seen.fill(1, from, to + 1);
		for (const by of [-w, w]) {
			if (from + by < 0 || from + by >= part.length) continue;
			for (let j = from + by, on = false; j <= to + by; j++) {
				const open = part[j] > 0 && !seen[j];
				if (open && !on) next.push(j);
				on = open;
			}
		}
	}
	for (let i = 0; i < part.length; i++) if (!seen[i]) part[i] = 0;
}

/** Down and right: two away in eight directions, and the four next to it. A drawn edge is never wider. */
const NEAR = Int8Array.from([-2, 0, 2, 0, 0, -2, 0, 2, -2, -2, -2, 2, 2, -2, 2, 2, -1, 0, 1, 0, 0, -1, 0, 1]);
/** At an edge the two colors are mixed. The old one is taken out of the mix, or it would stay as a rim. */
function unmix(data: Uint8ClampedArray, part: Uint8Array, w: number, h: number, old: number[], now: number[] | null) {
	const [was, had] = [data.slice(), part.slice()];
	const [r, g, b] = old;
	for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
		// Deep inside, or far away.
		if (had[i] === had[i - 1] && had[i] === had[i + 1] && had[i] === had[i - w] && had[i] === had[i + w] && (had[i] === 255 || !had[i])) continue;
		const x0 = x > 0 ? x - 1 : 0;
		const x1 = x < w - 1 ? x + 1 : x;
		let beside = had[i] > 0;
		for (let j = y > 0 ? y - 1 : 0; j <= y + 1 && j < h && !beside; j++) for (let k = x0; k <= x1; k++) if (had[j * w + k]) beside = true;
		if (!beside) continue;
		// The other color: the one close by that's least like the old.
		let most = 300;
		let other = -1;
		for (let n = 0; n < NEAR.length; n += 2) {
			const j = y + NEAR[n];
			const k = x + NEAR[n + 1];
			if (j < 0 || k < 0 || j >= h || k >= w || had[j * w + k]) continue;
			const at = (j * w + k) * 4;
			const d = (was[at] - r) * (was[at] - r) + (was[at + 1] - g) * (was[at + 1] - g) + (was[at + 2] - b) * (was[at + 2] - b);
			if (d > most) {
				most = d;
				other = at;
			}
		}
		if (other < 0) continue;
		const at = i * 4;
		const dr = was[other] - r;
		const dg = was[other + 1] - g;
		const db = was[other + 2] - b;
		const along = (was[at] - r) * dr + (was[at + 1] - g) * dg + (was[at + 2] - b) * db;
		const k = Math.min(1, Math.max(0, along / most));
		const off = (r + dr * k - was[at]) ** 2 + (g + dg * k - was[at + 1]) ** 2 + (b + db * k - was[at + 2]) ** 2;
		// A third color that only happens to be next to it.
		if (off > most * 0.09) continue;
		for (let c = 0; c < 3; c++) data[at + c] = now ? now[c] + (was[other + c] - now[c]) * k : was[other + c];
		if (!now) data[at + 3] = was[at + 3] * k;
		part[i] = 0;
	}
}

/** Moves the old color onto the new one, and everything around it along: what was darker stays darker by as much. */
function recolor(data: Uint8ClampedArray, part: Uint8Array, old: [number, number, number], now: [number, number, number]) {
	const [a, b, it] = [new Float64Array(3), new Float64Array(3), new Float64Array(3)];
	toLab(...old, a);
	toLab(...now, b);
	const was = Math.hypot(a[1], a[2]);
	const lighter = b[0] / Math.max(0.05, a[0]);
	const out = new Uint8ClampedArray(3);
	const [bA, bB, bL, aL] = [b[1], b[2], Math.max(0.05, b[0]), a[0]];
	for (let i = 0, at = 0; i < part.length; i++, at += 4) {
		if (!part[i]) continue;
		toLab(data[at], data[at + 1], data[at + 2], it);
		// Black can't be made light by multiplying: then it's moved.
		const L = Math.min(1, lighter > 2.5 ? it[0] + b[0] - aL : it[0] * lighter);
		const k = Math.min(1.3, was > 0.03 ? Math.sqrt(it[1] * it[1] + it[2] * it[2]) / was : L / bL);
		fromLab(L, bA * k, bB * k, out, 0);
		const m = part[i] / 255;
		data[at] += (out[0] - data[at]) * m;
		data[at + 1] += (out[1] - data[at + 1]) * m;
		data[at + 2] += (out[2] - data[at + 2]) * m;
	}
}

/** The color of the edge, if it's nearly the same all the way around. */
function alongEdge({ data, w, h }: Picture): string | null {
	const seen: number[][] = [];
	const step = Math.max(1, Math.round((w + h) / 400));
	const look = (x: number, y: number) => seen.push([...data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)]);
	for (let x = 0; x < w; x += step) for (const y of [0, h - 1]) look(x, y);
	for (let y = 0; y < h; y += step) for (const x of [0, w - 1]) look(x, y);
	const [r, g, b] = [0, 1, 2].map((c) => seen.map((s) => s[c]).sort((a, b) => a - b)[seen.length >> 1]);
	const same = seen.filter((s) => s[3] > 250 && Math.hypot(s[0] - r, s[1] - g, s[2] - b) < 9).length;
	return same > seen.length * 0.9 ? hexOf(r, g, b) : null;
}
/** The color that there's most of, leaving out what's nearly gray while there's anything else. */
function strongest({ data }: Picture): string {
	const boxes = new Map<number, number[]>();
	const it = new Float64Array(3);
	for (let i = 0; i < data.length; i += 28) {
		const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
		toLab(r, g, b, it);
		const at = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
		const box = boxes.get(at) ?? [0, 0, 0, 0, 0];
		[r, g, b, 1, Math.max(1e-6, Math.hypot(it[1], it[2]) - 0.05)].forEach((v, c) => (box[c] += v));
		boxes.set(at, box);
	}
	const best = [...boxes.values()].sort((a, b) => b[4] - a[4])[0];
	return hexOf(best[0] / best[3], best[1] / best[3], best[2] / best[3]);
}
