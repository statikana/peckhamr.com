/** A frame through the stack's steps for the picture, with the code that pictures use: for the stage and the cards. */
import type { Picture } from '../action.ts';
import { pictureOf } from './actions.ts';
import { FONT, SIZES, type Size } from './cues.ts';

export interface LookStep {
	do: string;
	values: Record<string, unknown>;
	/** For subtitles: what's said at that moment. */
	words?: string;
	/** How much light is left, where it fades. */
	dim?: number;
}
export interface LookOrder {
	id: number;
	frame: ImageBitmap;
	/** The size the frame stands for. */
	w: number;
	h: number;
	steps: LookStep[];
	/** The picture after each step, not only after the last. */
	each: boolean;
	fonts: string[];
}
export interface Looked {
	id: number;
	pictures: Array<ImageBitmap | null>;
	/** The size the last one stands for. */
	w: number;
	h: number;
}

let fonts: Promise<unknown> | undefined;
const canvas = new OffscreenCanvas(1, 1);
const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
const draw = (p: Picture) => {
	[canvas.width, canvas.height] = [p.w, p.h];
	ctx.putImageData(new ImageData(p.data as Uint8ClampedArray<ArrayBuffer>, p.w, p.h), 0, 0);
};

/** As cues.ts tells ffmpeg to. */
function letters(p: Picture, text: string, size: Size, top: boolean): Picture {
	draw(p);
	const high = Math.min(p.w, p.h) * SIZES[size];
	Object.assign(ctx, { font: `${high}px ${FONT}`, textAlign: 'center', textBaseline: 'alphabetic', lineJoin: 'round', lineWidth: high * 0.18, strokeStyle: '#000', fillStyle: '#fff' });
	const lines = text.split('\n').flatMap((line) => {
		const all = [''];
		for (const word of line.split(' ')) {
			const longer = `${all.at(-1)} ${word}`.trim();
			if (ctx.measureText(longer).width > p.w * 0.88 && all.at(-1)) all.push(word);
			else all[all.length - 1] = longer;
		}
		return all;
	});
	const step = high * 1.21;
	const from = top ? p.h * 0.05 + high * 0.97 : p.h * 0.95 - (lines.length - 1) * step - high * 0.24;
	for (const how of ['strokeText', 'fillText'] as const) lines.forEach((line, i) => ctx[how](line, p.w / 2, from + i * step));
	return { ...p, data: ctx.getImageData(0, 0, p.w, p.h).data };
}

const scope = self as unknown as { postMessage(message: Looked, give: Transferable[]): void; onmessage: (e: MessageEvent<LookOrder>) => void; fonts: FontFaceSet };
scope.onmessage = async ({ data: { id, frame, w, h, steps, each, fonts: urls } }) => {
	if (steps.some((s) => s.words)) await (fonts ??= Promise.all(urls.map((url) => new FontFace(FONT, `url(${url})`).load().then((f) => scope.fonts.add(f)))).catch(() => {}));
	[canvas.width, canvas.height] = [frame.width, frame.height];
	ctx.drawImage(frame, 0, 0);
	let p: Picture = { data: ctx.getImageData(0, 0, frame.width, frame.height).data, w: frame.width, h: frame.height, fullW: w, fullH: h };
	frame.close();
	const pictures: Looked['pictures'] = [];
	const show = () => (draw(p), pictures.push(canvas.transferToImageBitmap()));
	if (each) show();
	for (const s of steps) {
		try {
			if (s.words) p = letters(p, s.words, s.values.size as Size, !!s.values.top);
			else if (s.dim !== undefined) for (let i = 0; i < p.data.length; i++) i % 4 < 3 && (p.data[i] *= s.dim);
			else if (pictureOf.has(s.do)) p = { ...p, ...(await pictureOf.get(s.do)!.run(p, s.values)) };
		} catch {
			// The card says why.
		}
		if (each) show();
	}
	if (!each) show();
	scope.postMessage({ id, pictures, w: Math.round(p.fullW), h: Math.round(p.fullH) }, pictures.filter((b) => !!b));
};
