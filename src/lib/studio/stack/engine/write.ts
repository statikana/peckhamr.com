/** Pixels to a file, in any of the formats. The browser's own encoder where it has one, since that's quick and good. */
import { extrapolateTiles, findQualityForSize, PDF_OVERHEAD_BYTES, planTiles } from '../../estimateSize.ts';
import { buildPdfFromJpegPages } from '../../pdf.ts';
import { encodeBmp24, encodeTiffRgb, wrapPngAsIco } from '../../rawFormats.ts';
import { CannotDo } from '../action.ts';
import { FORMATS, type Format, type SaveAs } from '../formats.ts';
import type { Pixels } from '../pixels/pixels.ts';
import { resized } from '../pixels/resize.ts';
import { drawn, encoded, pixelsOf } from './canvas.ts';
import { writeAvif, writeWebp } from './codecs.ts';

export interface Written {
	blob: Blob;
	w: number;
	h: number;
	/** What it took to stay under the size asked for. */
	quality: number;
	/** The JPEG that's in a PDF. Nothing here opens one of those. */
	inside?: Blob;
}

/** The picture is ready for its format already: a Convert fills what's see-through, and makes an icon small. */
export async function write(p: Pixels, save: SaveAs): Promise<Written> {
	if (save.to === 'pdf') {
		const jpeg = await write(p, { ...save, to: 'jpg', most: save.most && Math.max(1, save.most - PDF_OVERHEAD_BYTES) });
		return { ...jpeg, blob: buildPdfFromJpegPages([{ jpegBytes: await bytesOf(jpeg.blob), imgW: jpeg.w, imgH: jpeg.h }], save.page), inside: jpeg.blob };
	}
	if (FORMATS[save.to].lossy && save.most) return under(p, save);
	return { blob: await one(p, save.to, save.quality), w: p.w, h: p.h, quality: save.quality };
}

/** The picture as the file has it, with what the format did to it. */
export async function readBack({ blob, inside, w, h }: Written): Promise<Pixels> {
	const image = await createImageBitmap(inside ?? blob);
	const pixels = pixelsOf(image, image, w, h);
	image.close();
	return pixels;
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

async function one(p: Pixels, to: Format, quality: number): Promise<Blob> {
	const { mime, name, lossy } = FORMATS[to];
	const file = (bytes: Uint8Array) => new Blob([bytes as BlobPart], { type: mime });
	if (to === 'bmp') return file(encodeBmp24(p.data, p.w, p.h));
	if (to === 'tiff') return file(encodeTiffRgb(p.data, p.w, p.h));
	if (to === 'avif') return writeAvif(p, quality);
	const blob = await encoded(drawn(p), to === 'ico' ? 'image/png' : mime, lossy ? quality : undefined);
	if (blob) return to === 'ico' ? file(wrapPngAsIco(await bytesOf(blob), p.w, p.h)) : blob;
	if (to === 'webp') return writeWebp(p, quality);
	throw new CannotDo(`This browser can’t write a ${name} of this size`);
}

/** Below this a picture looks bad, and fewer pixels look better. */
const WORST = 40;
/** The best quality that stays under `save.most` bytes. If even a poor one doesn't, the picture gets smaller. */
async function under(p: Pixels, save: SaveAs): Promise<Written> {
	const plan = planTiles(p.w, p.h);
	const tiles = plan.exact ? [] : plan.tiles.map((t) => cut(p, t.x, t.y, t.w, t.h));
	const speck: Pixels = { data: new Uint8ClampedArray(16 * 16 * 4).fill(255), w: 16, h: 16 };
	const sizeAt = async (quality: number) => {
		if (plan.exact) return (await one(p, save.to, quality)).size;
		const sizes: number[] = [];
		for (const t of tiles) sizes.push((await one(t, save.to, quality)).size);
		return extrapolateTiles(sizes, tiles.reduce((sum, t) => sum + t.w * t.h, 0), p.w * p.h, (await one(speck, save.to, quality)).size);
	};
	const found = (await findQualityForSize(sizeAt, save.most, WORST, 98))!;
	if (found.fits) {
		// Worked out from pieces, it can be a little off.
		for (let quality = found.quality; quality >= WORST; quality -= Math.max(1, Math.round(quality / 20))) {
			const blob = await one(p, save.to, quality);
			if (blob.size <= save.most) return { blob, w: p.w, h: p.h, quality };
		}
	}
	const k = Math.min(0.9, Math.sqrt(save.most / Math.max(found.bytes, save.most * 1.1)) * 0.97);
	if (Math.min(p.w, p.h) * k < 16) throw new CannotDo('It can’t be made that small');
	return under(resized(p, Math.round(p.w * k), Math.round(p.h * k)), save);
}

function cut(p: Pixels, x: number, y: number, w: number, h: number): Pixels {
	const data = new Uint8ClampedArray(w * h * 4);
	for (let row = 0; row < h; row++) {
		const at = ((y + row) * p.w + x) * 4;
		data.set(p.data.subarray(at, at + w * 4), row * w * 4);
	}
	return { data, w, h };
}
