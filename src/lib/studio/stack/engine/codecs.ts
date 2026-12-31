/**
 * What browsers can't do themselves: writing WebP (Safari) and AVIF (all of them), and opening HEIC (all but
 * Safari). Each is loaded the first time it's needed, from this site. They're Google's libwebp and libaom
 * (packed by jSquash, Apache 2.0) and libheif with libde265 (LGPL 3, used as it comes: github.com/catdad-experiments/libheif-js).
 */
import type { Pixels } from '../pixels/pixels.ts';

const once = <T>(load: () => Promise<T>) => {
	let it: Promise<T> | undefined;
	return () => (it ??= load().catch((err) => ((it = undefined), Promise.reject(err))));
};
const here = (path: string) => new URL(path, location.href).href;

const webp = once(async () => {
	const [{ default: start }, wasm] = await Promise.all([import('@jsquash/webp/codec/enc/webp_enc_simd.js'), import('@jsquash/webp/codec/enc/webp_enc_simd.wasm?url')]);
	return start({ noInitialRun: true, locateFile: () => here(wasm.default) });
});
const avif = once(async () => {
	const [{ default: start }, wasm] = await Promise.all([import('@jsquash/avif/codec/enc/avif_enc.js'), import('@jsquash/avif/codec/enc/avif_enc.wasm?url')]);
	return start({ noInitialRun: true, locateFile: () => here(wasm.default) });
});
const heif = once(async () => (await import('libheif-js/libheif-wasm/libheif-bundle.mjs')).default());

export async function writeWebp(p: Pixels, quality: number): Promise<Blob> {
	const { defaultOptions } = await import('@jsquash/webp/meta.js');
	// 100 means nothing is lost, as in Chrome's own.
	const bytes = (await webp()).encode(p.data, p.w, p.h, { ...defaultOptions, quality, lossless: quality >= 100 ? 1 : 0, method: 3 });
	if (!bytes) throw new Error('WebP can’t hold this picture');
	return new Blob([bytes.slice()], { type: 'image/webp' });
}

export async function writeAvif(p: Pixels, quality: number): Promise<Blob> {
	const { defaultOptions } = await import('@jsquash/avif/meta.js');
	// Its own numbers run higher: 60 looks like a JPEG's 85. There's one thread, so it's set to be quick, for a slightly larger file.
	const own = quality >= 100 ? 100 : Math.round(quality * 0.72);
	const bytes = (await avif()).encode(new Uint8Array(p.data.buffer), p.w, p.h, { ...defaultOptions, quality: own, speed: 9 });
	if (!bytes) throw new Error('AVIF can’t hold this picture');
	return new Blob([bytes.slice()], { type: 'image/avif' });
}

export const isHeic = (start: Uint8Array) => {
	const text = String.fromCharCode(...start.subarray(4, 12));
	return text.startsWith('ftyp') && /^(hei[cxms]|hev[cx]|mif1|msf1)$/.test(text.slice(4));
};
export async function readHeic(file: Blob): Promise<Pixels> {
	const lib = await heif();
	const [image] = new lib.HeifDecoder().decode(new Uint8Array(await file.arrayBuffer()));
	if (!image) throw new Error('There’s no picture in this HEIC file');
	const [w, h] = [image.get_width(), image.get_height()];
	const into = { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
	await new Promise<void>((done, fail) => image.display(into, (ok: unknown) => (ok ? done() : fail(new Error('This HEIC file can’t be read')))));
	image.free?.();
	return { data: into.data, w, h };
}
