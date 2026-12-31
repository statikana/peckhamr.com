/** Another number of pixels. */
import { CannotDo, choice, number, pictureAction } from '../action.ts';
import { cut } from '../pixels/cut.ts';
import type { Pixels } from '../pixels/pixels.ts';
import { resized } from '../pixels/resize.ts';

/** More than this fills the memory. */
const MOST = 100e6;
const side = { min: 1, max: 20_000, step: 10, unit: ' px' };
interface Values {
	how: 'longest' | 'shortest' | 'percent' | 'width' | 'height' | 'box';
	longest: number;
	shortest: number;
	percent: number;
	width: number;
	height: number;
	fit: 'inside' | 'fill' | 'stretch';
}
function target(v: Values, w: number, h: number): [number, number] {
	const by = (k: number): [number, number] => [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
	if (v.how === 'longest') return by(Math.min(1, v.longest / Math.max(w, h)));
	if (v.how === 'shortest') return by(Math.min(1, v.shortest / Math.min(w, h)));
	if (v.how === 'percent') return by(v.percent / 100);
	if (v.how === 'width') return [v.width, Math.max(1, Math.round((h * v.width) / w))];
	if (v.how === 'height') return [Math.max(1, Math.round((w * v.height) / h)), v.height];
	return v.fit === 'inside' ? by(Math.min(v.width / w, v.height / h)) : [v.width, v.height];
}

export const resize = pictureAction({
	id: 'resize',
	name: 'Resize',
	group: 'Shape',
	icon: 'M4 4h16v16H4zM4 12h8v8M12 12l5-5M13 7h4v4',
	words: 'smaller larger bigger shrink scale enlarge upscale downscale dimensions pixels percent width height 1080p thumbnail',
	values: {
		how: choice('By', 'longest', { longest: 'Longest side', shortest: 'Shortest side', percent: 'Percent', width: 'Width', height: 'Height', box: 'Both sides' }),
		longest: number('At most', 1920, { ...side, usual: [[1080, '1080'], [1280, '1280'], [1920, '1920'], [2560, '2560'], [3840, '3840']], when: (v) => v.how === 'longest' }),
		shortest: number('At most', 720, { ...side, usual: [[360, '360p'], [480, '480p'], [720, '720p'], [1080, '1080p'], [1440, '1440p'], [2160, '4K']], when: (v) => v.how === 'shortest' }),
		percent: number('Percent', 50, { min: 1, max: 800, step: 5, unit: '%', usual: [25, 50, 75, 200], when: (v) => v.how === 'percent' }),
		width: number('Width', 1080, { ...side, when: (v) => v.how === 'width' || v.how === 'box' }),
		height: number('Height', 1080, { ...side, when: (v) => v.how === 'height' || v.how === 'box' }),
		fit: choice('If the shape differs', 'inside', { inside: 'Fit inside', fill: 'Fill, and cut off the rest', stretch: 'Stretch' }, { when: (v) => v.how === 'box' })
	},
	says(v) {
		if (v.how === 'box') return `Resize to ${{ inside: 'fit', fill: 'fill', stretch: 'exactly' }[v.fit]} ${v.width} × ${v.height}`;
		return `Resize to ${{ longest: `at most ${v.longest} px`, shortest: `${v.shortest}p`, percent: `${v.percent}%`, width: `${v.width} px wide`, height: `${v.height} px high` }[v.how]}`;
	},
	// Something smaller than 1920 already would stay as it is.
	begin: (p) => ({ width: Math.min(side.max, p.fullW), height: Math.min(side.max, p.fullH), ...(Math.max(p.fullW, p.fullH) > 1920 ? {} : { how: 'percent' as const }) }),
	size: target,
	run(p, v) {
		const [fullW, fullH] = target(v, p.fullW, p.fullH);
		if (fullW * fullH > MOST) throw new CannotDo(`That would be ${Math.round((fullW * fullH) / 1e6)} megapixels. There’s room for ${MOST / 1e6}`);
		let from: Pixels = p;
		if (v.how === 'box' && v.fit === 'fill') {
			const shape = fullW / fullH;
			const [w, h] = [Math.max(1, Math.min(p.w, Math.round(p.h * shape))), Math.max(1, Math.min(p.h, Math.round(p.w / shape)))];
			from = cut(p, (p.w - w) >> 1, (p.h - h) >> 1, w, h);
		}
		// A small copy isn't made larger: it would only look as if there were more in it.
		const k = p.w < p.fullW ? Math.min(1, Math.max(from.w / fullW, from.h / fullH)) : 1;
		const { data, w, h } = resized(from, Math.max(1, Math.round(fullW * k)), Math.max(1, Math.round(fullH * k)));
		return { data, w, h, fullW, fullH, note: fullW === p.fullW && fullH === p.fullH ? 'It has that size already' : undefined };
	}
});
