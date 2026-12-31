/** Files to pixels: the whole picture, or a smaller copy. Turned upright the way the camera meant it. */
import { CannotDo, type Picture } from '../action.ts';
import { saveAs, type SaveAs } from '../formats.ts';
import type { Pixels } from '../pixels/pixels.ts';
import { canvasOf, drawn, encoded, pixelsOf } from './canvas.ts';
import { readHeic } from './codecs.ts';
import { hiddenIn } from '../hidden.ts';
import { jpegQuality, sniff } from './sniff.ts';
import type { Source, SourceInfo } from './talk.ts';

export interface Opened extends SourceInfo {
	/** The picture, no longer than `longest` on either side. */
	picture(longest?: number): Picture;
	/** Lets go of it. `picture` can't be asked any more. */
	close(): void;
}

/**
 * `ask` has the page make the picture: it can use an <img>, which opens a few things that nothing else
 * does (SVG everywhere, HEIC and TIFF in Safari). `most` is how many pixels there's room for.
 */
export async function openSource(source: Source, most: number, ask: (id: string) => Promise<ImageBitmap | null>): Promise<Opened> {
	const missing = () => new CannotDo('This browser can’t open this file');
	if (!source.file) return opened((await ask(source.id)) ?? fail(missing()), most, saveAs('pdf'), '', []);
	const start = new Uint8Array(await source.file.slice(0, 200_000).arrayBuffer());
	const { type, name } = sniff(start);
	const own = type === 'jpg' ? saveAs('jpg', { quality: jpegQuality(start) }) : type === 'heic' ? saveAs('jpg') : saveAs(type ?? 'png');
	const image = (await upright(source.file).catch(() => null)) ?? (await ask(source.id)) ?? (type === 'heic' ? await readHeic(source.file) : fail(missing()));
	return opened(image, most, own, name, hiddenIn(start));
}
function fail(err: Error): never {
	throw err;
}

function opened(image: ImageBitmap | Pixels, most: number, own: SaveAs, from: string, hidden: string[]): Opened {
	const [width, height] = 'data' in image ? [image.w, image.h] : [image.width, image.height];
	const k = Math.min(1, Math.sqrt(most / (width * height)));
	const [w, h] = [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))];
	return {
		w,
		h,
		was: k < 1 ? [width, height] : null,
		own,
		from,
		hidden,
		picture(longest = Infinity) {
			const small = Math.min(1, longest / Math.max(w, h));
			const [toW, toH] = [Math.max(1, Math.round(w * small)), Math.max(1, Math.round(h * small))];
			if ('data' in image && toW === width) return { data: image.data.slice(), w, h, fullW: w, fullH: h };
			return { ...pixelsOf('data' in image ? drawn(image) : image, { width, height }, toW, toH), fullW: w, fullH: h };
		},
		close: () => void ('close' in image && image.close())
	};
}

/** Some Safaris open a photo lying on its side, whatever the camera wrote about it. Then the page has to do it. */
let turns: Promise<boolean> | undefined;
async function upright(file: Blob): Promise<ImageBitmap | null> {
	const image = await createImageBitmap(file);
	if (await (turns ??= turnsPhotos())) return image;
	image.close();
	return null;
}
async function turnsPhotos(): Promise<boolean> {
	const canvas = canvasOf(2, 1);
	// Without anything drawn on it, a canvas can't be saved in every browser.
	canvas.getContext('2d');
	const blob = await encoded(canvas, 'image/jpeg');
	if (!blob) return false;
	const plain = new Uint8Array(await blob.arrayBuffer());
	// "Turn me a quarter", where a camera writes it.
	const note = [0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
	const { width } = await createImageBitmap(new Blob([plain.slice(0, 2), new Uint8Array(note), plain.slice(2)], { type: 'image/jpeg' }));
	return width === 1;
}
