/**
 * pdf.ts: minimal image-to-PDF writer (one JPEG per page, DCTDecode). Shared by Studio and Cosmo's Convert.
 */

export type PdfPageLayout = 'fit' | 'letter' | 'a4';

export interface JpegPage {
	jpegBytes: Uint8Array;
	imgW: number;
	imgH: number;
}

interface PlacedPage extends JpegPage {
	pageW: number;
	pageH: number;
	drawW: number;
	drawH: number;
	offX: number;
	offY: number;
}

function placePage(p: JpegPage, layout: PdfPageLayout): PlacedPage {
	const { imgW, imgH } = p;
	// 'fit': 96 dpi pixels -> 72 dpi points, page is exactly the image.
	let pageW = Math.max(1, Number((imgW * 0.75).toFixed(2)));
	let pageH = Math.max(1, Number((imgH * 0.75).toFixed(2)));
	let drawW = pageW;
	let drawH = pageH;
	let offX = 0;
	let offY = 0;

	if (layout === 'letter' || layout === 'a4') {
		const baseW = layout === 'letter' ? 612 : 595.28;
		const baseH = layout === 'letter' ? 792 : 841.89;
		const landscape = imgW > imgH;
		pageW = landscape ? baseH : baseW;
		pageH = landscape ? baseW : baseH;
		const margin = 18;
		const scale = Math.min((pageW - margin * 2) / Math.max(1, imgW), (pageH - margin * 2) / Math.max(1, imgH));
		drawW = Number((imgW * scale).toFixed(2));
		drawH = Number((imgH * scale).toFixed(2));
		offX = Number(((pageW - drawW) / 2).toFixed(2));
		offY = Number(((pageH - drawH) / 2).toFixed(2));
	}
	return { ...p, pageW, pageH, drawW, drawH, offX, offY };
}

/** Pure PDF assembly: no DOM, so it runs under `node --test`. */
export function buildPdfFromJpegPages(input: JpegPage[], layout: PdfPageLayout = 'fit'): Blob {
	const enc = new TextEncoder();
	const pages = input.map((p) => placePage(p, layout));

	const chunks: BlobPart[] = [];
	let byteOffset = 0;
	const pushBytes = (arr: Uint8Array) => {
		chunks.push(new Uint8Array(arr));
		byteOffset += arr.byteLength;
	};
	const pushStr = (s: string) => pushBytes(enc.encode(s));

	// Header with binary comment marker
	pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

	const totalObjects = 2 + pages.length * 3;
	const offsets = new Array<number>(totalObjects + 1).fill(0);

	offsets[1] = byteOffset;
	pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

	const kidsRefs = pages.map((_, idx) => `${3 + idx * 3} 0 R`).join(' ');
	offsets[2] = byteOffset;
	pushStr(`2 0 obj\n<< /Type /Pages /Kids [ ${kidsRefs} ] /Count ${pages.length} >>\nendobj\n`);

	// Per page: Page (3 + 3i), Contents (4 + 3i), Image XObject (5 + 3i)
	pages.forEach((p, idx) => {
		const pageObjId = 3 + idx * 3;
		const contentObjId = 4 + idx * 3;
		const imgObjId = 5 + idx * 3;

		offsets[pageObjId] = byteOffset;
		pushStr(
			`${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 ${p.pageW} ${p.pageH} ] /Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
		);

		const contentBytes = enc.encode(`q\n${p.drawW} 0 0 ${p.drawH} ${p.offX} ${p.offY} cm\n/Im0 Do\nQ\n`);
		offsets[contentObjId] = byteOffset;
		pushStr(`${contentObjId} 0 obj\n<< /Length ${contentBytes.byteLength} >>\nstream\n`);
		pushBytes(contentBytes);
		pushStr('\nendstream\nendobj\n');

		offsets[imgObjId] = byteOffset;
		pushStr(
			`${imgObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.imgW} /Height ${p.imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.byteLength} >>\nstream\n`
		);
		pushBytes(p.jpegBytes);
		pushStr('\nendstream\nendobj\n');
	});

	const xrefOffset = byteOffset;
	pushStr(`xref\n0 ${totalObjects + 1}\n0000000000 65535 f \n`);
	for (let id = 1; id <= totalObjects; id++) {
		pushStr(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
	}
	pushStr(`trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

	return new Blob(chunks, { type: 'application/pdf' });
}

/** Browser-only: flattens each canvas onto white, JPEG-encodes it, and builds a PDF. */
export function buildPdfFromCanvases(
	canvases: HTMLCanvasElement[],
	layout: PdfPageLayout,
	qualityPct: number
): Blob {
	const q = Math.max(0.1, Math.min(1.0, qualityPct / 100));
	const pages: JpegPage[] = canvases.map((src) => {
		const rgb = document.createElement('canvas');
		rgb.width = src.width;
		rgb.height = src.height;
		const ctx = rgb.getContext('2d')!;
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(0, 0, rgb.width, rgb.height);
		ctx.drawImage(src, 0, 0);
		const binStr = atob(rgb.toDataURL('image/jpeg', q).split(',')[1] || '');
		const jpegBytes = new Uint8Array(binStr.length);
		for (let i = 0; i < binStr.length; i++) jpegBytes[i] = binStr.charCodeAt(i);
		return { jpegBytes, imgW: rgb.width, imgH: rgb.height };
	});
	return buildPdfFromJpegPages(pages, layout);
}
