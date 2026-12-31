/** Blur's relatives: what changes how sharp, clean or rough it looks. */
import { choice, color, number, pictureAction, scaleOf } from '../action.ts';
import { gauss } from '../pixels/gauss.ts';
import { rgbOf } from '../pixels/pixels.ts';
import { light } from '../pixels/tones.ts';

const group = 'Blur and detail' as const;

export const pixelate = pictureAction({
	id: 'pixelate', name: 'Pixelate', group, area: true,
	icon: 'M4 4h5.3v5.3H4zM14.7 4H20v5.3h-5.3zM9.3 9.3h5.4v5.4H9.3zM4 14.7h5.3V20H4zM14.7 14.7H20V20h-5.3z',
	words: 'mosaic censor blocks hide face plate anonymize retro',
	values: { size: number('Blocks', 16, { min: 2, max: 500, step: 2, unit: ' px', usual: [8, 16, 32, 64] }) },
	says: (v) => `Pixelate ${v.size} px`,
	begin: (p) => ({ size: [64, 32, 16].find((s) => s <= Math.max(p.fullW, p.fullH) / 50) ?? 8 }),
	run(p, v) {
		const { data, w, h } = p;
		const size = v.size * scaleOf(p);
		const ends = (all: number) => {
			const out = [0];
			for (let i = 1; out.at(-1)! < all; i++) out.push(Math.min(all, Math.max(out.at(-1)! + 1, Math.round(i * size))));
			return out;
		};
		const [xs, ys] = [ends(w), ends(h)];
		for (let row = 1; row < ys.length; row++) for (let col = 1; col < xs.length; col++) {
			const [top, bottom, left, right] = [ys[row - 1], ys[row], xs[col - 1], xs[col]];
			let r = 0;
			let g = 0;
			let b = 0;
			let a = 0;
			for (let y = top; y < bottom; y++) for (let i = (y * w + left) * 4, end = (y * w + right) * 4; i < end; i += 4) {
				const k = data[i + 3];
				r += data[i] * k;
				g += data[i + 1] * k;
				b += data[i + 2] * k;
				a += k;
			}
			const [mr, mg, mb, ma] = [r / (a || 1), g / (a || 1), b / (a || 1), a / ((bottom - top) * (right - left))];
			for (let y = top; y < bottom; y++) for (let i = (y * w + left) * 4, end = (y * w + right) * 4; i < end; i += 4) {
				data[i] = mr;
				data[i + 1] = mg;
				data[i + 2] = mb;
				data[i + 3] = ma;
			}
		}
		return p;
	}
});

export const sharpen = pictureAction({
	id: 'sharpen', name: 'Sharpen', group, area: true,
	icon: 'M12 3.5 20.5 19h-17zM12 9v5M12 16.5h.01',
	words: 'sharper crisp clear focus unsharp mask detail clarity blurry',
	values: {
		amount: number('How much', 100, { min: 10, max: 500, step: 10, unit: '%', usual: [50, 100, 150, 250] }),
		radius: number('Radius', 1.5, { min: 0.3, max: 100, step: 0.5, places: 1, unit: ' px', usual: [0.8, 1.5, 3, [30, '30 px, for clarity']] })
	},
	says: (v) => `Sharpen ${v.amount}%, ${v.radius} px`,
	run(p, v) {
		const soft = { data: p.data.slice(), w: p.w, h: p.h };
		gauss(soft, v.radius * scaleOf(p));
		const k = v.amount / 100;
		const d = p.data;
		const s = soft.data;
		for (let i = 0; i < d.length; i += 4) {
			d[i] += (d[i] - s[i]) * k;
			d[i + 1] += (d[i + 1] - s[i + 1]) * k;
			d[i + 2] += (d[i + 2] - s[i + 2]) * k;
		}
		return p;
	}
});

export const denoise = pictureAction({
	id: 'denoise', name: 'Less noise', group, area: true,
	icon: 'M4 12c2-5 4-5 5.5 0s3 5 4.5 0 3.5-4 6 0M5 5h.01M10 4h.01M15 6h.01M19 4h.01M5 19h.01M9 20h.01M14 18h.01M19 20h.01',
	words: 'grain grainy denoise clean smooth night iso speckles skin',
	values: { amount: number('How much', 40, { min: 5, max: 100, step: 5, unit: '%', usual: [20, 40, 60, 100] }) },
	says: (v) => `Less noise ${v.amount}%`,
	run(p, v) {
		// Flat parts are averaged. Where it varies by more than noise does, there's an edge, and it stays (a guided filter).
		const { data, w, h } = p;
		const n = w * h;
		const keep = new Float32Array(n);
		for (let i = 0, at = 0; i < n; i++, at += 4) keep[i] = light(data[at], data[at + 1], data[at + 2]);
		const r = Math.max(1, Math.round((2 + v.amount / 33) * scaleOf(p)));
		const mean = keep.slice();
		boxed(mean, w, h, r);
		for (let i = 0; i < n; i++) keep[i] *= keep[i];
		boxed(keep, w, h, r);
		// A smaller copy has less noise to begin with.
		const noise = (v.amount * 0.35) ** 2 * scaleOf(p);
		for (let i = 0; i < n; i++) {
			const vary = Math.max(0, keep[i] - mean[i] * mean[i]);
			keep[i] = vary / (vary + noise);
		}
		boxed(keep, w, h, 1);
		const soft = { data: data.slice(), w, h };
		gauss(soft, r * 0.8);
		const s = soft.data;
		for (let i = 0, at = 0; i < n; i++, at += 4) {
			const k = keep[i];
			data[at] = s[at] + (data[at] - s[at]) * k;
			data[at + 1] = s[at + 1] + (data[at + 1] - s[at + 1]) * k;
			data[at + 2] = s[at + 2] + (data[at + 2] - s[at + 2]) * k;
		}
		return p;
	}
});
/** The average of a square around each, in place, by a running sum. */
function boxed(a: Float32Array, w: number, h: number, r: number) {
	const wide = 2 * r + 1;
	const line = new Float32Array(w);
	for (let y = 0; y < h; y++) {
		const at = y * w;
		line.set(a.subarray(at, at + w));
		let sum = 0;
		for (let i = -r; i <= r; i++) sum += line[Math.max(0, Math.min(w - 1, i))];
		for (let x = 0; x < w; x++) {
			a[at + x] = sum / wide;
			sum += line[Math.min(w - 1, x + r + 1)] - line[Math.max(0, x - r)];
		}
	}
	// Down, whole rows at a time: column by column, each value would come from another piece of memory.
	const sums = new Float64Array(w);
	const kept = Array.from({ length: wide + 1 }, () => new Float32Array(w));
	const row = (y: number) => a.subarray(y * w, (y + 1) * w);
	const was = (y: number) => kept[Math.max(0, Math.min(h - 1, y)) % kept.length];
	for (let y = 0; y <= Math.min(h - 1, r); y++) was(y).set(row(y));
	for (let i = -r; i <= r; i++) was(i).forEach((v, x) => (sums[x] += v));
	for (let y = 0; y < h; y++) {
		if (y + r + 1 < h) was(y + r + 1).set(row(y + r + 1));
		const [out, next, last] = [row(y), was(y + r + 1), was(y - r)];
		for (let x = 0; x < w; x++) {
			out[x] = sums[x] / wide;
			sums[x] += next[x] - last[x];
		}
	}
}

export const vignette = pictureAction({
	id: 'vignette', name: 'Vignette', group,
	icon: 'M3.5 5.5h17v13h-17zM18 12c0 2.5-2.7 4.5-6 4.5S6 14.5 6 12s2.7-4.5 6-4.5 6 2 6 4.5z',
	words: 'dark corners edges fade frame old lens',
	values: {
		amount: number('How much', 50, { min: 5, max: 100, step: 5, unit: '%', usual: [25, 50, 75, 100] }),
		size: number('Starts at', 50, { min: 0, max: 95, step: 5, unit: '%', usual: [25, 50, 75] }),
		color: color('Color', '#000000')
	},
	says: (v) => `Vignette ${v.amount}%`,
	run(p, v) {
		const { data, w, h } = p;
		const [r, g, b] = rgbOf(v.color);
		const from = v.size / 100;
		for (let y = 0, i = 0; y < h; y++) {
			const dy = ((y + 0.5) / h) * 2 - 1;
			for (let x = 0; x < w; x++, i += 4) {
				const dx = ((x + 0.5) / w) * 2 - 1;
				// 0 in the middle, 1 in the corners.
				const t = (Math.sqrt((dx * dx + dy * dy) / 2) - from) / (1 - from);
				if (t <= 0) continue;
				const by = (v.amount / 100) * t * t * (3 - 2 * t);
				data[i] += (r - data[i]) * by;
				data[i + 1] += (g - data[i + 1]) * by;
				data[i + 2] += (b - data[i + 2]) * by;
			}
		}
		return p;
	}
});

export const grain = pictureAction({
	id: 'grain', name: 'Grain', group, area: true, random: true,
	icon: 'M5 5h.01M10 7h.01M15 4h.01M19 8h.01M7 11h.01M12 12h.01M17 13h.01M4 16h.01M9 17h.01M14 18h.01M19 19h.01M6 20.5h.01',
	words: 'noise film analog texture gritty',
	values: {
		amount: number('How much', 25, { min: 2, max: 100, step: 5, unit: '%', usual: [10, 25, 50] }),
		size: number('Size', 2, { min: 1, max: 20, unit: ' px', usual: [1, 2, 4] })
	},
	says: (v) => `Grain ${v.amount}%`,
	begin: (p) => ({ size: Math.max(1, Math.min(20, Math.round(Math.max(p.fullW, p.fullH) / 1500))) }),
	run(p, v) {
		const { data, w, h } = p;
		const each = 1 / Math.max(1, v.size * scaleOf(p));
		const k = v.amount * 0.9;
		for (let y = 0, i = 0; y < h; y++) {
			const row = Math.imul(Math.floor(y * each), 374761393);
			for (let x = 0; x < w; x++, i += 4) {
				// Made up from where it is, so it's the same grain every time.
				let n = (Math.imul(Math.floor(x * each), 668265263) + row) | 0;
				n = Math.imul(n ^ (n >>> 13), 1274126177);
				n ^= n >>> 16;
				const by = ((n >>> 0) / 4294967296 + (Math.imul(n, 2246822519) >>> 0) / 4294967296 - 1) * k;
				data[i] += by;
				data[i + 1] += by;
				data[i + 2] += by;
			}
		}
		return p;
	}
});

export const scan = pictureAction({
	id: 'scan', name: 'Clean up a scan', group, area: true,
	icon: 'M6 3.5h12v17H6zM9 8h6M9 11.5h6M9 15h4M3 12h.01M21 12h.01',
	words: 'document paper white background shadow text page receipt notes handwriting whiteboard',
	values: {
		look: choice('Ink', 'gray', { gray: 'Black', color: 'Keep its colors' }),
		strength: number('How strong', 50, { min: 0, max: 100, step: 10, unit: '%', usual: [25, 50, 75, 100] })
	},
	says: (v) => `Clean up a scan${v.look === 'color' ? ', in color' : ''}`,
	run(p, v) {
		// What the paper looks like without the ink: how light it is around, shadows and all.
		const { data } = p;
		const paper = { data: data.slice(), w: p.w, h: p.h };
		gauss(paper, Math.max(2, (Math.min(p.fullW, p.fullH) / 24) * scaleOf(p)));
		const s = paper.data;
		const k = 1 + (v.strength / 100) * 1.8;
		const curve = Float32Array.from({ length: 512 }, (_, i) => (i / 256 >= 0.86 ? 1 : Math.max(0, Math.min(1, (i / 220 - 0.57) * k + 0.57))) * 255);
		for (let i = 0; i < data.length; i += 4) {
			const behind = Math.max(40, light(s[i], s[i + 1], s[i + 2]));
			const y = light(data[i], data[i + 1], data[i + 2]);
			const to = curve[Math.min(511, Math.round((y / behind) * 256))];
			// In color: what sets it apart from the paper's own tint is added back.
			for (let c = 0; c < 3; c++) data[i + c] = v.look === 'gray' || to === 255 ? to : to + (data[i + c] * behind) / Math.max(40, s[i + c]) - y;
		}
		return p;
	}
});
