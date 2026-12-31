/** Round corners, up to a circle. */
import { color, number, pictureAction } from '../action.ts';
import { fillUnder } from '../pixels/pixels.ts';

export const round = pictureAction({
	id: 'round',
	name: 'Round corners',
	group: 'Shape',
	icon: 'M4 20v-8a8 8 0 0 1 8-8h8',
	words: 'circle rounded radius avatar profile icon oval',
	values: {
		radius: number('Radius', 20, { min: 1, max: 100, step: 5, unit: '%', usual: [10, 20, 50, [100, 'As round as it gets']] }),
		under: color('Behind them', 'none', { clear: true })
	},
	says: (v) => (v.radius === 100 ? 'Round it off' : `Round corners ${v.radius}%`),
	run(p, v) {
		const { data, w, h } = p;
		const r = (Math.min(w, h) / 2) * (v.radius / 100);
		const most = Math.min(Math.ceil(r), Math.ceil(w / 2), Math.ceil(h / 2));
		for (let y = 0; y < most; y++) for (let x = 0; x < most; x++) {
			const inside = r - Math.hypot(r - x - 0.5, r - y - 0.5) + 0.5;
			if (inside >= 1) break;
			const k = Math.max(0, inside);
			// The same in all four. On a picture one pixel wide they're the same place.
			for (const at of new Set([y * w + x, y * w + w - 1 - x, (h - 1 - y) * w + x, (h - 1 - y) * w + w - 1 - x])) data[at * 4 + 3] *= k;
		}
		if (v.under !== 'none') fillUnder(p, v.under);
		return p;
	}
});
