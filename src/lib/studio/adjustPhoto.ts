/** Studio's edits to a picture: crop, size, rotation, colors. */
import { applyDocScanToCanvas, applyUnsharpMaskToCanvas } from './browserEngine.ts';
import { cropRectToPixels } from './crop.ts';
import { flattensAlpha, newCanvas } from './encodeImage.ts';
import { rotationLayout } from './rotate.ts';
import type { PhotoSettings } from './settings.ts';

export const CROP_ASPECTS: Record<string, number> = { '1:1': 1, '16:9': 16 / 9, '9:16': 9 / 16, '4:3': 4 / 3, '3:2': 3 / 2, a4: 1 / 1.4142 };

export function cssFilter(p: PhotoSettings): string {
	return [
		p.brightness !== 1 && `brightness(${p.brightness})`,
		p.contrast !== 1 && `contrast(${p.contrast})`,
		p.saturation !== 1 && `saturate(${p.saturation})`,
		(p.grayscale || p.docScan) && 'grayscale(1)',
		p.invert && 'invert(1)',
		p.sepia && 'sepia(1)',
		p.blurPx > 0 && `blur(${p.blurPx}px)`,
		p.docScan && 'contrast(1.65) brightness(1.08)'
	]
		.filter(Boolean)
		.join(' ');
}

/** What of the source is kept: the drawn box, else the biggest centered area of the chosen shape. */
function cropOf(p: PhotoSettings, w: number, h: number) {
	if (p.cropRect) return cropRectToPixels(p.cropRect, w, h);
	const ratio = CROP_ASPECTS[p.cropAspect];
	if (!ratio) return { x: 0, y: 0, w, h };
	if (w / h > ratio) {
		const cw = Math.round(h * ratio);
		return { x: Math.floor((w - cw) / 2), y: 0, w: cw, h };
	}
	const ch = Math.round(w / ratio);
	return { x: 0, y: Math.floor((h - ch) / 2), w, h: ch };
}

/** Stretches brightness so the darkest point is black and the lightest white. */
function autoLevel(ctx: CanvasRenderingContext2D, w: number, h: number) {
	const image = ctx.getImageData(0, 0, w, h);
	const d = image.data;
	let min = 255;
	let max = 0;
	for (let i = 0; i < d.length; i += 4) {
		const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
		if (lum < min) min = lum;
		if (lum > max) max = lum;
	}
	const span = Math.max(1, max - min);
	if (span >= 250) return;
	for (let i = 0; i < d.length; i++) if (i % 4 !== 3) d[i] = ((d[i] - min) * 255) / span;
	ctx.putImageData(image, 0, 0);
}

/**
 * The picture with every edit applied. `natural` is the size of the file on screen: a width or
 * height that differs from it was typed in. `null` leaves typed sizes out, for pages of all sizes.
 */
export function adjustPhoto(source: ImageBitmap | HTMLCanvasElement, p: PhotoSettings, natural: { w: number; h: number } | null): HTMLCanvasElement {
	const crop = cropOf(p, source.width, source.height);
	let { w, h } = crop;
	const typed = natural && p.width > 0 && p.height > 0 && (p.width !== natural.w || p.height !== natural.h);
	if (typed) [w, h] = [p.width, p.height];
	else {
		const longest = Math.max(w, h);
		const k = p.maxDim > 0 && longest > p.maxDim ? p.maxDim / longest : p.scalePct / 100;
		if (k !== 1 && k > 0) [w, h] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
	}

	const box = rotationLayout(w, h, p.rotateDeg, p.fineAngle, p.lockSize);
	const { canvas, ctx } = newCanvas(box.canvasW, box.canvasH, flattensAlpha(p.format));
	ctx.filter = cssFilter(p) || 'none';
	ctx.save();
	ctx.translate(box.canvasW / 2, box.canvasH / 2);
	if (box.totalDeg) ctx.rotate((box.totalDeg * Math.PI) / 180);
	ctx.scale((p.flipH ? -1 : 1) * box.scale, (p.flipV ? -1 : 1) * box.scale);
	ctx.drawImage(source, crop.x, crop.y, crop.w, crop.h, -w / 2, -h / 2, w, h);
	ctx.restore();
	ctx.filter = 'none';

	if (p.autocontrast) autoLevel(ctx, box.canvasW, box.canvasH);
	if (p.docScan) applyDocScanToCanvas(canvas);
	if (Math.abs(p.sharpness - 1) >= 0.05) applyUnsharpMaskToCanvas(canvas, p.sharpness);
	return canvas;
}
