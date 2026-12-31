/** Room around the picture. */
import { choice, color, number, pictureAction, scaleOf } from '../action.ts';
import { placed } from '../pixels/cut.ts';

interface Values {
	to: 'around' | 'square' | 'wide' | 'story';
	width: number;
}
const SHAPES = { around: null, square: 1, wide: 16 / 9, story: 9 / 16 };
function layout({ to, width }: Values, w: number, h: number): [number, number] {
	const [bw, bh] = [w + 2 * width, h + 2 * width];
	const shape = SHAPES[to];
	return shape ? [Math.max(bw, Math.round(bh * shape)), Math.max(bh, Math.round(bw / shape))] : [bw, bh];
}

export const border = pictureAction({
	id: 'border',
	name: 'Border',
	group: 'Shape',
	icon: 'M3.5 3.5h17v17h-17zM7.5 7.5h9v9h-9z',
	words: 'padding frame margin edge space around square instagram white canvas extend',
	values: {
		to: choice('Shape', 'around', { around: 'The same all around', square: 'To a square', wide: 'To 16:9', story: 'To 9:16' }),
		width: number('Width', 40, { min: 0, max: 4000, step: 5, unit: ' px', usual: [0, 20, 40, 80, 160] }),
		color: color('Color', '#ffffff', { clear: true })
	},
	says: (v) => (v.to === 'around' ? `Border ${v.width} px` : `Border to ${{ square: 'a square', wide: '16:9', story: '9:16' }[v.to]}${v.width ? `, at least ${v.width} px` : ''}`),
	begin: (p) => ({ width: [160, 80, 40, 20].find((w) => w <= Math.max(20, Math.max(p.fullW, p.fullH) / 25)) }),
	size: (v, w, h) => layout(v, w, h),
	run(p, v) {
		const [fullW, fullH] = layout(v, p.fullW, p.fullH);
		const k = scaleOf(p);
		const [w, h] = [Math.max(p.w, Math.round(fullW * k)), Math.max(p.h, Math.round(fullH * k))];
		return { ...placed(p, w, h, (w - p.w) >> 1, (h - p.h) >> 1, v.color), fullW, fullH };
	}
});
