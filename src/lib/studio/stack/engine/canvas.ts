/** The few things a canvas is needed for: getting at a picture's pixels, and the browser's own encoders. In a worker or on the page. */
import type { Pixels } from '../pixels/pixels.ts';

export type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

export const canvasOf = (w: number, h: number): AnyCanvas => (typeof document === 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h }));
/** For reading pixels back, so the browser keeps them where that's quick. */
export const context = (canvas: AnyCanvas) => canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

/** In the asked format, or null: without an encoder for it, browsers quietly give a PNG. */
export async function encoded(canvas: AnyCanvas, mime: string, quality?: number): Promise<Blob | null> {
	const q = quality === undefined ? undefined : Math.max(0.01, Math.min(1, quality / 100));
	const blob = 'convertToBlob' in canvas ? await canvas.convertToBlob({ type: mime, quality: q }) : await new Promise<Blob | null>((done) => canvas.toBlob(done, mime, q));
	return blob?.type === mime ? blob : null;
}

export function drawn(p: Pixels): AnyCanvas {
	const canvas = canvasOf(p.w, p.h);
	context(canvas).putImageData(new ImageData(p.data, p.w, p.h), 0, 0);
	return canvas;
}

/** Rows read at once. Older iPhones have no canvas over 16.7 million pixels, so a big picture is read piece by piece. */
const AT_ONCE = 4_000_000;
export function pixelsOf(image: CanvasImageSource, from: { width: number; height: number }, w: number, h: number): Pixels {
	const rows = Math.max(1, Math.min(h, Math.floor(AT_ONCE / w)));
	const canvas = canvasOf(w, rows);
	const ctx = context(canvas);
	ctx.imageSmoothingQuality = 'high';
	if (rows === h) {
		ctx.drawImage(image, 0, 0, w, h);
		return { data: ctx.getImageData(0, 0, w, h).data as Pixels['data'], w, h };
	}
	const data = new Uint8ClampedArray(w * h * 4);
	for (let y = 0; y < h; y += rows) {
		const n = Math.min(rows, h - y);
		ctx.clearRect(0, 0, w, rows);
		ctx.drawImage(image, 0, (y * from.height) / h, from.width, (n * from.height) / h, 0, 0, w, n);
		data.set(ctx.getImageData(0, 0, w, n).data, y * w * 4);
	}
	return { data, w, h };
}
