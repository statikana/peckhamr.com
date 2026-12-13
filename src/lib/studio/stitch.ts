/**
 * stitch.ts: layout for joining images into one, either stacked (vertical) or in a row
 * (horizontal). Each piece is centered across the other axis.
 */

export type StitchDirection = 'vertical' | 'horizontal';

export interface StitchLayout {
	width: number;
	height: number;
	positions: Array<{ x: number; y: number }>;
}

export function stitchLayout(sizes: Array<{ w: number; h: number }>, direction: StitchDirection): StitchLayout {
	if (direction === 'vertical') {
		const width = Math.max(0, ...sizes.map((s) => s.w));
		let y = 0;
		const positions = sizes.map((s) => {
			const pos = { x: Math.floor((width - s.w) / 2), y };
			y += s.h;
			return pos;
		});
		return { width, height: y, positions };
	}
	const height = Math.max(0, ...sizes.map((s) => s.h));
	let x = 0;
	const positions = sizes.map((s) => {
		const pos = { x, y: Math.floor((height - s.h) / 2) };
		x += s.w;
		return pos;
	});
	return { width: x, height, positions };
}
