/** A page or a sign that was photographed at a slant, seen straight on. Its corners are set on the picture: ui/Corners.svelte. */
import { CannotDo, own, pictureAction, scaleOf } from '../action.ts';
import { slantTo, straightened, type Spot } from '../pixels/turn.ts';

const START: Spot[] = [{ x: 0.08, y: 0.08 }, { x: 0.92, y: 0.08 }, { x: 0.92, y: 0.92 }, { x: 0.08, y: 0.92 }];
const place = (v: unknown, or: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : or);
const clean = (raw: unknown): Spot[] => START.map((s, i) => {
	const it = (Array.isArray(raw) ? raw[i] : null) as Partial<Spot> | null;
	return { x: place(it?.x, s.x), y: place(it?.y, s.y) };
});

/** About as large as the page is in the picture: its longer side each way. */
function sizeOf(corners: Spot[], w: number, h: number): [number, number] {
	const far = (i: number, j: number) => Math.hypot((corners[i].x - corners[j].x) * w, (corners[i].y - corners[j].y) * h);
	return [Math.max(1, Math.round(Math.max(far(0, 1), far(3, 2)))), Math.max(1, Math.round(Math.max(far(0, 3), far(1, 2))))];
}
/** Going around, every corner turns the same way. Otherwise lines would cross, and there's no such page. */
export const isPage = (corners: Spot[]) => corners.every((a, i) => {
	const [b, c] = [corners[(i + 1) % 4], corners[(i + 2) % 4]];
	return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 1e-4;
});

export const straighten = pictureAction({
	id: 'straighten',
	name: 'Straighten a page',
	group: 'Shape',
	icon: 'M7.5 6 18 4l2.5 15L3.5 20zM8 10.5l7-1M7 15h9.5',
	words: 'perspective corners document paper scan receipt whiteboard slide skew distort keystone',
	values: { corners: own(START, clean) },
	says: () => 'Straighten a page',
	size: (v, w, h) => (isPage(v.corners) ? sizeOf(v.corners, w, h) : [w, h]),
	run(p, v) {
		if (!isPage(v.corners)) throw new CannotDo('The corners have to go around the page without crossing');
		const [fullW, fullH] = sizeOf(v.corners, p.fullW, p.fullH);
		const k = scaleOf(p);
		const [w, h] = [Math.max(1, Math.round(fullW * k)), Math.max(1, Math.round(fullH * k))];
		return { ...straightened(p, w, h, slantTo(v.corners.map((c) => ({ x: c.x * p.w, y: c.y * p.h })), w, h)), fullW, fullH };
	}
});
