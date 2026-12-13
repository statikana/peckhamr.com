/**
 * crop.ts: geometry for Studio's drag-to-crop box. Rects are normalized to the source
 * image (0..1 on each axis) so they survive any resize. `ratio` is the wanted
 * width/height in *pixels*; it's converted with the source's own aspect.
 */

export interface CropRect {
	x: number;
	y: number;
	w: number;
	h: number;
}

export type CropHandle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Pixel aspect ratio (w/h) -> normalized ratio, given the source's width and height. */
export function normRatio(pixelRatio: number, srcW: number, srcH: number): number {
	return (pixelRatio * srcH) / srcW;
}

/** Largest rect with normalized ratio `r` (or a square in pixels when r is null) centered in the image. */
export function initialCropRect(srcW: number, srcH: number, pixelRatio: number | null, fill = 0.8): CropRect {
	const r = normRatio(pixelRatio ?? 1, srcW, srcH);
	let w = fill;
	let h = w / r;
	if (h > fill) {
		h = fill;
		w = h * r;
	}
	return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/** Re-fits `rect` to ratio `r` around its center, staying inside the image. */
export function fitToRatio(rect: CropRect, r: number): CropRect {
	const cx = rect.x + rect.w / 2;
	const cy = rect.y + rect.h / 2;
	const area = rect.w * rect.h;
	let w = Math.sqrt(area * r);
	let h = w / r;
	const k = Math.min(1, 1 / w, 1 / h);
	w *= k;
	h *= k;
	return { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
}

/**
 * New rect after dragging `handle` by (dx, dy) in normalized units, from `start`.
 * Free-form when r is null; otherwise keeps normalized ratio r, anchored on the
 * opposite corner (corners) or the opposite edge's center (edges).
 */
export function dragCropRect(
	start: CropRect,
	handle: CropHandle,
	dx: number,
	dy: number,
	r: number | null,
	min = 0.02
): CropRect {
	if (handle === 'move') {
		return { ...start, x: clamp(start.x + dx, 0, 1 - start.w), y: clamp(start.y + dy, 0, 1 - start.h) };
	}
	const left = start.x;
	const top = start.y;
	const right = start.x + start.w;
	const bottom = start.y + start.h;
	const hasW = handle.includes('w');
	const hasE = handle.includes('e');
	const hasN = handle.includes('n');
	const hasS = handle.includes('s');

	if (r === null) {
		let l = left;
		let t = top;
		let rt = right;
		let b = bottom;
		if (hasW) l = clamp(left + dx, 0, right - min);
		if (hasE) rt = clamp(right + dx, left + min, 1);
		if (hasN) t = clamp(top + dy, 0, bottom - min);
		if (hasS) b = clamp(bottom + dy, top + min, 1);
		return { x: l, y: t, w: rt - l, h: b - t };
	}

	// Ratio-locked. Pick the size the drag asks for, then shrink it until it fits the bounds.
	const horizontal = hasE || hasW;
	const vertical = hasN || hasS;
	let w = start.w + (hasE ? dx : hasW ? -dx : 0);
	let h = start.h + (hasS ? dy : hasN ? -dy : 0);
	if (horizontal && vertical) {
		// Corner: follow whichever axis moved further (in ratio terms).
		if (Math.abs(w - start.w) >= Math.abs(h - start.h) * r) h = w / r;
		else w = h * r;
	} else if (horizontal) {
		h = w / r;
	} else {
		w = h * r;
	}
	w = Math.max(w, min, min * r);
	h = w / r;

	// Anchor point and the room available from it.
	const ax = hasW ? right : hasE ? left : left + start.w / 2;
	const ay = hasN ? bottom : hasS ? top : top + start.h / 2;
	const roomW = hasW ? ax : hasE ? 1 - ax : 2 * Math.min(ax, 1 - ax);
	const roomH = hasN ? ay : hasS ? 1 - ay : 2 * Math.min(ay, 1 - ay);
	const k = Math.min(1, roomW / w, roomH / h);
	w *= k;
	h *= k;

	const x = hasW ? ax - w : hasE ? ax : ax - w / 2;
	const y = hasN ? ay - h : hasS ? ay : ay - h / 2;
	return { x, y, w, h };
}

/** Normalized rect -> integer source-pixel rect, at least 1 px and inside the image. */
export function cropRectToPixels(rect: CropRect, srcW: number, srcH: number) {
	const x = clamp(Math.round(rect.x * srcW), 0, srcW - 1);
	const y = clamp(Math.round(rect.y * srcH), 0, srcH - 1);
	const w = clamp(Math.round(rect.w * srcW), 1, srcW - x);
	const h = clamp(Math.round(rect.h * srcH), 1, srcH - y);
	return { x, y, w, h };
}
