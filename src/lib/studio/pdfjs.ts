/** Reading PDFs in the browser. */
import { loadPdfJs } from './engines.ts';

export const openPdf = async (file: File): Promise<any> => (await loadPdfJs()).getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;

/** One page as a picture. */
export async function drawPage(doc: any, number: number, dpi: number): Promise<HTMLCanvasElement> {
	const page = await doc.getPage(Math.max(1, Math.min(doc.numPages, number)));
	const viewport = page.getViewport({ scale: Math.max(72, Math.min(400, dpi)) / 72 });
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(viewport.width));
	canvas.height = Math.max(1, Math.round(viewport.height));
	const ctx = canvas.getContext('2d')!;
	ctx.fillStyle = '#fff';
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	await page.render({ canvasContext: ctx, viewport }).promise;
	return canvas;
}

/** "1-3, 5" as page numbers that exist, each once, in the order given. */
export function pagesInRange(range: string, total: number): number[] {
	const pages = new Set<number>();
	for (const part of range.split(',')) {
		const [a, b = a] = part.split('-').map((n) => parseInt(n, 10));
		if (Number.isNaN(a) || Number.isNaN(b)) continue;
		for (let p = Math.max(1, Math.min(a, b)); p <= Math.min(total, Math.max(a, b)); p++) pages.add(p);
	}
	return [...pages];
}
