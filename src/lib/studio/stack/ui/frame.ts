/** Dragging a box on the picture by its corners, its sides or as a whole, with a finger, the mouse or the arrow keys. */
import { dragCropRect, type CropHandle, type CropRect } from '../../crop.ts';
import type { View } from './view.svelte.ts';

export const HANDLES: CropHandle[] = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'];
export const NAMES: Record<CropHandle, string> = { move: 'The frame', n: 'Top', s: 'Bottom', e: 'Right side', w: 'Left side', nw: 'Top left', ne: 'Top right', sw: 'Bottom left', se: 'Bottom right' };
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
/** How far an arrow key goes: a pixel of the picture, or ten with Shift. */
export function arrow(e: KeyboardEvent, size: { w: number; h: number }): { x: number; y: number } | null {
	const way = ARROWS[e.key];
	if (!way) return null;
	e.preventDefault();
	const by = e.shiftKey ? 10 : 1;
	return { x: (way[0] * by) / size.w, y: (way[1] * by) / size.h };
}

/** Follows the finger from here until it lets go. How far it went is in parts of the picture. */
export function follow(e: PointerEvent & { currentTarget: HTMLElement }, view: View, move: (x: number, y: number) => void, end: () => void) {
	if (e.button) return;
	// The stage would move the picture. A second finger still gets there.
	e.stopPropagation();
	e.preventDefault();
	const [el, x, y] = [e.currentTarget, e.clientX, e.clientY];
	el.setPointerCapture(e.pointerId);
	el.focus({ preventScroll: true });
	const on = (m: PointerEvent) => move((m.clientX - x) / view.wide, (m.clientY - y) / view.high);
	el.addEventListener('pointermove', on);
	el.addEventListener('lostpointercapture', () => (el.removeEventListener('pointermove', on), end()), { once: true });
}
export const dragged = (rect: CropRect, handle: CropHandle, x: number, y: number, ratio: number | null = null) => dragCropRect(rect, handle, x, y, ratio, 0.01);
