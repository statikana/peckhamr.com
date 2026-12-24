/** A canvas as a file, in any of the image formats (or a one-page PDF). */
import { encodeBmp24, encodeTiffRgb, wrapPngAsIco } from './browserEngine.ts';
import { buildPdfFromCanvases, type PdfPageLayout } from './pdf.ts';

export const IMAGE_MIME: Record<string, string> = {
	jpg: 'image/jpeg',
	png: 'image/png',
	webp: 'image/webp',
	avif: 'image/avif',
	bmp: 'image/bmp',
	tiff: 'image/tiff',
	ico: 'image/x-icon',
	pdf: 'application/pdf'
};

/** Formats without transparency: draw on white first, or see-through areas come out black. */
export const flattensAlpha = (format: string) => ['jpg', 'bmp', 'tiff', 'pdf'].includes(format);

export const toBlob = (canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob | null> => new Promise((resolve) => canvas.toBlob(resolve, mime, quality));

export function newCanvas(w: number, h: number, white = false) {
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d')!;
	if (white) {
		ctx.fillStyle = '#fff';
		ctx.fillRect(0, 0, w, h);
	}
	return { canvas, ctx };
}

export async function encodeImage(canvas: HTMLCanvasElement, format: string, quality: number, layout: PdfPageLayout = 'fit'): Promise<Blob> {
	const mime = IMAGE_MIME[format];
	if (format === 'pdf') return buildPdfFromCanvases([canvas], layout, quality);
	if (format === 'bmp' || format === 'tiff') {
		const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
		const bytes = (format === 'bmp' ? encodeBmp24 : encodeTiffRgb)(data, canvas.width, canvas.height);
		return new Blob([bytes.slice()], { type: mime });
	}
	if (format === 'ico') {
		const k = Math.min(1, 256 / Math.max(canvas.width, canvas.height));
		const icon = newCanvas(Math.max(1, Math.round(canvas.width * k)), Math.max(1, Math.round(canvas.height * k)));
		icon.ctx.drawImage(canvas, 0, 0, icon.canvas.width, icon.canvas.height);
		const png = await toBlob(icon.canvas, 'image/png');
		if (!png) throw new Error('PNG encode failed');
		return new Blob([wrapPngAsIco(new Uint8Array(await png.arrayBuffer()), icon.canvas.width, icon.canvas.height).slice()], { type: mime });
	}
	const blob = await toBlob(canvas, mime, format === 'png' ? undefined : Math.max(1, Math.min(100, quality)) / 100);
	// Browsers without an encoder quietly give a PNG; that mustn't be saved as something else.
	if (!blob || blob.type !== mime) throw new Error(`This browser can’t write ${format.toUpperCase()}. Pick another format.`);
	return blob;
}
