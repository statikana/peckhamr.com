/** The small ones for light and color: each is a table, or a sum of the three colors. */
import { CannotDo, color, number, pictureAction, scaleOf, yes } from '../action.ts';
import { gauss } from '../pixels/gauss.ts';
import { averaged, rgbOf } from '../pixels/pixels.ts';
import { byLight, byTable, counts, light, mix, table } from '../pixels/tones.ts';

const group = 'Light and color' as const;
const signed = (n: number) => `${n > 0 ? '+' : ''}${n}%`;
const percent = (label: string, start: number, max = 100) => number(label, start, { min: -100, max, step: 5, unit: '%', usual: [-50, -20, 20, 50].map((n): [number, string] => [n, signed(n)]) });

export const brightness = pictureAction({
	id: 'brightness', name: 'Brightness', group, area: true,
	icon: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4',
	words: 'lighter darker light dark bright exposure dim',
	values: { by: percent('Brightness', 20, 200) },
	says: (v) => `Brightness ${signed(v.by)}`,
	run: (p, v) => (byTable(p, table((x) => x * (1 + v.by / 100))), p)
});
export const contrast = pictureAction({
	id: 'contrast', name: 'Contrast', group, area: true,
	icon: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0zM12 4v16M12 8h6.5M12 12h8M12 16h6.5',
	words: 'punch flat faded stronger',
	values: { by: percent('Contrast', 20, 200) },
	says: (v) => `Contrast ${signed(v.by)}`,
	run: (p, v) => (byTable(p, table((x) => (x - 128) * (1 + v.by / 100) + 128)), p)
});
export const gamma = pictureAction({
	id: 'gamma', name: 'Gamma', group, area: true,
	icon: 'M4 20V4M4 20h16M4 20C5 11 10 6 20 5',
	words: 'midtones curve lighter darker brighten middle',
	values: { gamma: number('Gamma', 1.4, { min: 0.2, max: 5, step: 0.1, places: 2, usual: [0.6, 0.8, 1.2, 1.4, 1.8, 2.2] }) },
	says: (v) => `Gamma ${v.gamma}`,
	run: (p, v) => (byTable(p, table((x) => 255 * (x / 255) ** (1 / v.gamma))), p)
});
export const shadows = pictureAction({
	id: 'shadows', name: 'Shadows and highlights', group, area: true,
	icon: 'M4 17c3 0 4-10 8-10s5 10 8 10M4 20.5h16M4 3.5h16',
	words: 'lift dark areas backlight hdr recover sky fill light too dark too bright',
	values: { shadows: percent('Dark parts', 40), highlights: percent('Light parts', -20) },
	says: (v) => `Shadows ${signed(v.shadows)}, highlights ${signed(v.highlights)}`,
	run(p, v) {
		// How light it is around each pixel decides, not the pixel itself: that keeps the detail in it.
		const around = { data: p.data.slice(), w: p.w, h: p.h };
		gauss(around, Math.max(1, (Math.max(p.fullW, p.fullH) / 80) * scaleOf(p)));
		const s = (v.shadows / 100) * (v.shadows > 0 ? 2.2 : 0.9);
		const h = (v.highlights / 100) * (v.highlights > 0 ? 2.2 : 0.9);
		const by = Float32Array.from({ length: 256 }, (_, i) => 1 + s * (1 - i / 255) ** 2 + h * (i / 255) ** 2 * (1.4 - i / 255));
		const d = p.data;
		const a = around.data;
		for (let i = 0; i < d.length; i += 4) {
			const k = by[Math.round(light(a[i], a[i + 1], a[i + 2]))];
			d[i] *= k;
			d[i + 1] *= k;
			d[i + 2] *= k;
		}
		return p;
	}
});
export const levels = pictureAction({
	id: 'levels', name: 'Auto level', group, area: true,
	icon: 'M4 20v-7M8 20V8M12 20V4M16 20v-9M20 20v-4',
	words: 'automatic fix enhance improve histogram stretch cast normalize',
	values: { cast: yes('Take out a color cast', false) },
	says: (v) => `Auto level${v.cast ? ', without a color cast' : ''}`,
	run(p, v) {
		const all = counts(p);
		const total = all[0].reduce((a, b) => a + b, 0);
		// The darkest and lightest half percent can be specks.
		const end = (c: Uint32Array, from: number, step: number) => {
			for (let i = from, seen = 0; i >= 0 && i < 256; i += step) if ((seen += c[i]) > total * 0.005) return i;
			return from;
		};
		const each = all.map((c) => [end(c, 0, 1), end(c, 255, -1)]);
		const whole = [Math.min(...each.map((e) => e[0])), Math.max(...each.map((e) => e[1]))];
		const ends = v.cast ? each : [whole, whole, whole];
		if (ends.every(([a, z]) => a === 0 && z === 255)) return { ...p, note: 'It uses the whole range already' };
		const [r, g, b] = ends.map(([a, z]) => table((x) => (z > a ? ((x - a) * 255) / (z - a) : x)));
		byTable(p, r, g, b);
		return p;
	}
});

/** Weights that keep gray gray. `k`: 0 is gray, 1 as it is. */
const strength = (k: number) => [0.2126 + 0.7874 * k, 0.7152 * (1 - k), 0.0722 * (1 - k), 0.2126 * (1 - k), 0.7152 + 0.2848 * k, 0.0722 * (1 - k), 0.2126 * (1 - k), 0.7152 * (1 - k), 0.0722 + 0.9278 * k];
export const saturation = pictureAction({
	id: 'saturation', name: 'Saturation', group, area: true,
	icon: 'M12 3.5c3 3.7 5.5 6.5 5.5 10a5.5 5.5 0 0 1-11 0c0-3.5 2.5-6.3 5.5-10zM12 19v-8',
	words: 'vivid colorful vibrant muted dull stronger colors pale',
	values: { by: percent('Saturation', 30, 200) },
	says: (v) => `Saturation ${signed(v.by)}`,
	run: (p, v) => (mix(p, strength(1 + v.by / 100)), p)
});
export const warmth = pictureAction({
	id: 'warmth', name: 'Warmth and tint', group, area: true,
	icon: 'M10 4.5a2 2 0 0 1 4 0V13a4.5 4.5 0 1 1-4 0zM12 9v8',
	words: 'temperature white balance warmer cooler colder yellow blue green magenta cast skin',
	values: { warmth: percent('Warmer', 25), tint: percent('Pinker', 0) },
	says: (v) => [v.warmth && `${v.warmth > 0 ? 'Warmer' : 'Cooler'} ${Math.abs(v.warmth)}%`, v.tint && `${v.tint > 0 ? 'Pinker' : 'Greener'} ${Math.abs(v.tint)}%`].filter(Boolean).join(', ') || 'Warmth and tint',
	run(p, v) {
		const [w, t] = [v.warmth / 100, v.tint / 100];
		const k = [1 + 0.3 * w + 0.12 * t, 1 - 0.2 * t, 1 - 0.35 * w + 0.12 * t];
		// As light as before.
		const all = light(k[0], k[1], k[2]);
		const [r, g, b] = k.map((c) => table((x) => (x * c) / all));
		byTable(p, r, g, b);
		return p;
	}
});
export const hue = pictureAction({
	id: 'hue', name: 'Hue', group, area: true,
	icon: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0zM12 4v5M19 16l-4.5-2.5M5 16l4.5-2.5M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
	words: 'shift colors rotate rainbow all colors recolor',
	values: { by: number('Around the color wheel', 60, { min: -180, max: 180, step: 5, unit: '°', usual: [-120, -60, 60, 120, 180] }) },
	says: (v) => `Hue ${v.by > 0 ? '+' : ''}${v.by}°`,
	run(p, v) {
		const [c, s] = [Math.cos((v.by * Math.PI) / 180), Math.sin((v.by * Math.PI) / 180)];
		// A turn around gray that keeps how light it is (as in SVG's hueRotate).
		mix(p, [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928, 0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283, 0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072]);
		return p;
	}
});
export const gray = pictureAction({
	id: 'gray', name: 'Black and white', group, area: true,
	icon: 'M4 4h16v16H4zM4 20 20 4M13 16h4M15 14v4M7 8h4',
	words: 'grayscale greyscale gray grey monochrome no color desaturate bw',
	values: {},
	says: () => 'Black and white',
	run: (p) => (mix(p, strength(0)), p)
});
export const sepia = pictureAction({
	id: 'sepia', name: 'Sepia', group, area: true,
	icon: 'M4 6h16v13H4zM8 6l1.5-2h5L16 6M15.5 12.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0z',
	words: 'old photo brown vintage retro antique',
	values: {},
	says: () => 'Sepia',
	run: (p) => (mix(p, [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131]), p)
});
export const invert = pictureAction({
	id: 'invert', name: 'Invert', group, area: true,
	icon: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0zM12 4v16a8 8 0 0 0 0-16z',
	words: 'negative opposite dark mode reverse colors film',
	values: {},
	says: () => 'Invert',
	run: (p) => (byTable(p, table((x) => 255 - x)), p)
});
export const duotone = pictureAction({
	id: 'duotone', name: 'Two tones', group, area: true,
	icon: 'M15 9.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0zM20 14.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0z',
	words: 'duotone gradient map two colors tint poster',
	values: { dark: color('Dark parts', '#35214f'), pale: color('Light parts', '#ffd866') },
	says: (v) => `Two tones, ${v.dark} and ${v.pale}`,
	run(p, v) {
		const [a, b] = [rgbOf(v.dark), rgbOf(v.pale)];
		byLight(p, (x) => a.map((c, i) => c + ((b[i] - c) * x) / 255) as [number, number, number]);
		return p;
	}
});
export const threshold = pictureAction({
	id: 'threshold', name: 'Only black or white', group, area: true,
	icon: 'M4 4h16v16H4zM12 4v16M12 7h8M12 10h8M12 13h8M12 16h8',
	words: 'threshold stamp stencil fax ink binary 1 bit',
	values: { at: number('White from', 50, { min: 1, max: 99, step: 2, unit: '%', usual: [30, 40, 50, 60, 70] }) },
	says: (v) => `Only black or white, from ${v.at}%`,
	begin(p) {
		// Where dark and light are best told apart (Otsu).
		const c = new Float64Array(256);
		for (let i = 0; i < p.data.length; i += 4) c[Math.round(light(p.data[i], p.data[i + 1], p.data[i + 2]))]++;
		const all = p.w * p.h;
		const sum = c.reduce((a, n, i) => a + n * i, 0);
		let [best, at, below, part] = [-1, 128, 0, 0];
		for (let i = 0; i < 255; i++) {
			below += c[i];
			part += c[i] * i;
			if (!below || below === all) continue;
			const apart = (part / below - (sum - part) / (all - below)) ** 2 * below * (all - below);
			if (apart > best) [best, at] = [apart, i];
		}
		return { at: Math.min(99, Math.max(1, Math.round(((at + 1) / 255) * 100))) };
	},
	run: (p, v) => (byLight(p, (x) => (x >= v.at * 2.55 ? [255, 255, 255] : [0, 0, 0])), p)
});

export const fewer = pictureAction({
	id: 'fewer', name: 'Fewer colors', group, area: true,
	icon: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
	words: 'posterize palette reduce limit indexed comic flat 8 bit',
	values: { count: number('Colors', 8, { min: 2, max: 64, usual: [2, 4, 8, 16, 32] }) },
	says: (v) => `${v.count} colors`,
	run(p, v) {
		const by = Math.max(1, Math.round(Math.max(p.w, p.h) / 160));
		const small = by > 1 ? averaged(p, by) : p;
		const some: number[][] = [];
		for (let i = 0; i < small.data.length; i += 4) if (small.data[i + 3] > 127) some.push([small.data[i], small.data[i + 1], small.data[i + 2]]);
		if (!some.length) throw new CannotDo('There’s nothing in it but see-through');
		const colors = palette(some, v.count);
		// The closest one for each of 32 × 32 × 32 colors, once.
		const near = Uint8Array.from({ length: 32 ** 3 }, (_, i) => closest([((i >> 10) << 3) + 4, (((i >> 5) & 31) << 3) + 4, ((i & 31) << 3) + 4], colors));
		const d = p.data;
		for (let i = 0; i < d.length; i += 4) {
			const c = colors[near[((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3)]];
			d[i] = c[0];
			d[i + 1] = c[1];
			d[i + 2] = c[2];
		}
		return p;
	}
});
function closest([r, g, b]: number[], colors: number[][]): number {
	let [best, at] = [Infinity, 0];
	for (let i = 0; i < colors.length; i++) {
		const c = colors[i];
		const far = 2 * (r - c[0]) ** 2 + 4 * (g - c[1]) ** 2 + 3 * (b - c[2]) ** 2;
		if (far < best) [best, at] = [far, i];
	}
	return at;
}
/** Splits the colors in two where they differ most, again and again, then moves each to the middle of what's closest to it. */
function palette(some: number[][], count: number): number[][] {
	const boxes = [some];
	while (boxes.length < count) {
		const widest = boxes.map((box, i) => {
			const spans = [0, 1, 2].map((c) => {
				let [low, high] = [255, 0];
				for (const x of box) [low, high] = [Math.min(low, x[c]), Math.max(high, x[c])];
				return high - low;
			});
			const c = spans.indexOf(Math.max(...spans));
			return { i, c, score: spans[c] * Math.sqrt(box.length) };
		}).sort((a, b) => b.score - a.score)[0];
		if (!widest.score) break;
		const box = boxes[widest.i].sort((a, b) => a[widest.c] - b[widest.c]);
		boxes.splice(widest.i, 1, box.slice(0, box.length >> 1), box.slice(box.length >> 1));
	}
	let colors = boxes.map((box) => [0, 1, 2].map((c) => box.reduce((sum, x) => sum + x[c], 0) / box.length));
	for (let round = 0; round < 4; round++) {
		const sums = colors.map(() => [0, 0, 0, 0]);
		for (const x of some) {
			const s = sums[closest(x, colors)];
			for (let c = 0; c < 3; c++) s[c] += x[c];
			s[3]++;
		}
		colors = colors.map((c, i) => (sums[i][3] ? sums[i].slice(0, 3).map((n) => n / sums[i][3]) : c));
	}
	return colors;
}
