/** Changing colors one by one: by a table for each of red, green and blue, or by mixing them. */
import type { Pixels } from './pixels.ts';

export const table = (f: (v: number) => number) => Uint8ClampedArray.from({ length: 256 }, (_, i) => f(i));

export function byTable({ data }: Pixels, r: Uint8ClampedArray, g = r, b = r): void {
	for (let i = 0; i < data.length; i += 4) {
		data[i] = r[data[i]];
		data[i + 1] = g[data[i + 1]];
		data[i + 2] = b[data[i + 2]];
	}
}

/** Each new color is a sum of the old three: three rows of three. */
export function mix({ data }: Pixels, k: number[]): void {
	const [a, b, c, d, e, f, g, h, j] = k;
	for (let i = 0; i < data.length; i += 4) {
		const x = data[i];
		const y = data[i + 1];
		const z = data[i + 2];
		data[i] = a * x + b * y + c * z;
		data[i + 1] = d * x + e * y + f * z;
		data[i + 2] = g * x + h * y + j * z;
	}
}

/** How light, 0 to 255, as a screen's colors add up. */
export const light = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Every lightness gets a color of its own. */
export function byLight({ data }: Pixels, color: (v: number) => [number, number, number]): void {
	const all = Uint8ClampedArray.from({ length: 256 * 3 }, (_, i) => color((i / 3) | 0)[i % 3]);
	for (let i = 0; i < data.length; i += 4) {
		const at = Math.round(light(data[i], data[i + 1], data[i + 2])) * 3;
		data[i] = all[at];
		data[i + 1] = all[at + 1];
		data[i + 2] = all[at + 2];
	}
}

/** How often each value comes up in red, green and blue. See-through pixels don't count. */
export function counts({ data }: Pixels): Uint32Array[] {
	const all = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
	for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 127) for (let c = 0; c < 3; c++) all[c][data[i + c]]++;
	return all;
}
