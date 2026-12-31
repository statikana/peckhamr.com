/** Turns the picture: by quarters without losing anything, or by any angle. */
import { choice, color, number, pictureAction } from '../action.ts';
import { mapped, quarter } from '../pixels/turn.ts';

type Corners = 'keep' | 'cut' | 'same';
const slanted = (v: { angle: number }) => v.angle % 90 !== 0;

/** By how many quarters, and what's left: -45 to 45 degrees. */
export const parts = (angle: number) => {
	const quarters = Math.round(angle / 90);
	return { quarters: quarters * 90, rest: ((angle - quarters * 90) * Math.PI) / 180, swap: quarters % 2 !== 0 };
};
/** The new size, and how many times as large the picture is drawn in it. */
export function layout(angle: number, corners: Corners, w: number, h: number) {
	const { rest, swap } = parts(angle);
	const [bw, bh] = swap ? [h, w] : [w, h];
	const [c, s] = [Math.cos(rest), Math.abs(Math.sin(rest))];
	const [boxW, boxH] = [bw * c + bh * s, bw * s + bh * c];
	if (corners === 'keep') return { w: Math.max(1, Math.round(boxW)), h: Math.max(1, Math.round(boxH)), zoom: 1 };
	const inside = Math.min(bw / boxW, bh / boxH);
	if (corners === 'same') return { w: bw, h: bh, zoom: inside };
	return { w: Math.max(1, Math.floor(bw * inside)), h: Math.max(1, Math.floor(bh * inside)), zoom: 1 };
}

export const rotate = pictureAction({
	id: 'rotate',
	name: 'Rotate',
	group: 'Shape',
	icon: 'M20 5v5h-5M19.4 10A8 8 0 1 0 20 14',
	words: 'turn tilt straighten level horizon crooked angle degrees sideways',
	values: {
		angle: number('Angle', 90, { min: -180, max: 180, places: 1, unit: '°', usual: [[-90, '90° left'], [90, '90° right'], [180, '180°']] }),
		corners: choice('Corners', 'keep', { keep: 'Keep everything', cut: 'Cut them off', same: 'Same size, smaller picture' }, { when: slanted }),
		under: color('Behind it', 'none', { clear: true, when: (v) => slanted(v) && v.corners !== 'cut' })
	},
	says: (v) => `Rotate ${Math.abs(v.angle)}°${v.angle < 0 && v.angle > -180 ? ' left' : ''}`,
	size(v, w, h) {
		const to = layout(v.angle, v.corners, w, h);
		return [to.w, to.h];
	},
	run(p, v) {
		const { quarters, rest, swap } = parts(v.angle);
		const turned = quarter(p, quarters);
		const [fullW, fullH] = swap ? [p.fullH, p.fullW] : [p.fullW, p.fullH];
		if (!rest) return { ...turned, fullW, fullH };
		const full = layout(v.angle, v.corners, p.fullW, p.fullH);
		const k = turned.w / fullW;
		const [w, h] = [Math.max(1, Math.round(full.w * k)), Math.max(1, Math.round(full.h * k))];
		const [c, s] = [Math.cos(rest) / full.zoom, Math.sin(rest) / full.zoom];
		const from = { xx: c, xy: s, x0: (turned.w - c * w - s * h) / 2, yx: -s, yy: c, y0: (turned.h + s * w - c * h) / 2 };
		return { ...mapped(turned, w, h, from, v.under), fullW: full.w, fullH: full.h };
	}
});
