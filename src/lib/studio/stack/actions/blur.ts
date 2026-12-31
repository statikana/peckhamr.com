/** Gaussian blur. */
import { number, pictureAction, scaleOf } from '../action.ts';
import { gauss } from '../pixels/gauss.ts';

const USUAL = [1, 2, 4, 8, 16, 32];

export const blur = pictureAction({
	id: 'blur',
	name: 'Gaussian blur',
	group: 'Blur and detail',
	icon: 'M12 3c3.5 4.2 6 7.3 6 10.5a6 6 0 0 1-12 0C6 10.3 8.5 7.2 12 3z',
	words: 'soften smooth unfocus out of focus hide',
	area: true,
	values: {
		radius: number('Radius', 4, { min: 0.3, max: 300, places: 1, unit: ' px', usual: USUAL })
	},
	says: (v) => `Gaussian blur ${v.radius} px`,
	// What shows on a small picture is nothing on a big one.
	begin: (p) => ({ radius: USUAL.findLast((r) => r <= Math.max(4, Math.max(p.fullW, p.fullH) / 300)) }),
	run(p, v) {
		gauss(p, v.radius * scaleOf(p));
		return p;
	}
});
