/** Cuts a piece out. The frame is set on the picture: ui/CropFrame.svelte. */
import { cropRectToPixels, type CropRect } from '../../crop.ts';
import { own, pictureAction, scaleOf } from '../action.ts';
import { cut } from '../pixels/cut.ts';

/** Width by height. 'free' is any shape. */
export const RATIOS: Record<string, number | null> = { free: null, '1:1': 1, '4:3': 4 / 3, '3:2': 3 / 2, '16:9': 16 / 9, '3:4': 3 / 4, '2:3': 2 / 3, '9:16': 9 / 16, A4: 210 / 297 };

const part = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min);
const cleanRect = (raw: unknown): CropRect => {
	const r = (raw && typeof raw === 'object' ? raw : { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }) as Record<string, unknown>;
	const [x, y] = [part(r.x, 0, 0.999), part(r.y, 0, 0.999)];
	return { x, y, w: part(r.w, 0.001, 1 - x), h: part(r.h, 0.001, 1 - y) };
};

export const crop = pictureAction({
	id: 'crop',
	name: 'Crop',
	group: 'Shape',
	icon: 'M7 2.5V17h14.5M2.5 7H17v14.5',
	words: 'cut trim frame square ratio aspect cut off edges zoom in part 16:9 4:3 a4',
	values: {
		rect: own({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, cleanRect),
		ratio: own('free', (raw) => (typeof raw === 'string' && Object.hasOwn(RATIOS, raw) ? raw : 'free'))
	},
	says: (v) => (v.ratio === 'free' ? 'Crop' : `Crop to ${v.ratio}`),
	size: (v, w, h) => {
		const box = cropRectToPixels(v.rect, w, h);
		return [box.w, box.h];
	},
	run(p, v) {
		const box = cropRectToPixels(v.rect, p.fullW, p.fullH);
		const k = scaleOf(p);
		const [w, h] = [Math.min(p.w, Math.max(1, Math.round(box.w * k))), Math.min(p.h, Math.max(1, Math.round(box.h * k)))];
		return { ...cut(p, Math.min(p.w - w, Math.round(box.x * k)), Math.min(p.h - h, Math.round(box.y * k)), w, h), fullW: box.w, fullH: box.h };
	}
});
