/** Pixels, and small things every part of the arithmetic needs. No DOM: this runs in a worker, and in node for the tests. */
export interface Pixels {
	/** RGBA, a byte each, colors not multiplied by how solid they are. */
	data: Uint8ClampedArray<ArrayBuffer>;
	w: number;
	h: number;
}

export const blank = (w: number, h: number): Pixels => ({ data: new Uint8ClampedArray(w * h * 4), w, h });
/** Four bytes as one number: for copying whole pixels, and for looking at how solid they are (the top byte). */
export const whole = (data: Uint8ClampedArray<ArrayBuffer>) => new Uint32Array(data.buffer, data.byteOffset, data.length >> 2);

/** Nothing in it is see-through. */
export function solid({ data }: Pixels): boolean {
	const px = whole(data);
	for (let i = 0; i < px.length; i++) if (px[i] < 0xff000000) return false;
	return true;
}

export const rgbOf = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
export const hexOf = (r: number, g: number, b: number) => `#${[r, g, b].map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;

/** Puts a color under what's see-through. */
export function fillUnder({ data }: Pixels, hex: string): void {
	const [r, g, b] = rgbOf(hex);
	for (let i = 0; i < data.length; i += 4) {
		const a = data[i + 3];
		if (a === 255) continue;
		const k = a / 255;
		data[i] = r + (data[i] - r) * k;
		data[i + 1] = g + (data[i + 1] - g) * k;
		data[i + 2] = b + (data[i + 2] - b) * k;
		data[i + 3] = 255;
	}
}

/** A smaller copy: every `by` × `by` pixels as one. What's left over at the right and bottom makes smaller groups. */
export function averaged({ data, w, h }: Pixels, by: number): Pixels {
	const out = blank(Math.ceil(w / by), Math.ceil(h / by));
	const sums = new Float64Array(out.w * 5);
	for (let y = 0; y < out.h; y++) {
		sums.fill(0);
		for (let sy = y * by, end = Math.min(h, sy + by); sy < end; sy++) {
			let s = sy * w * 4;
			for (let to = 0; to < sums.length; to += 5) {
				for (const stop = Math.min((sy + 1) * w * 4, s + by * 4); s < stop; s += 4) {
					const a = data[s + 3];
					sums[to] += data[s] * a;
					sums[to + 1] += data[s + 1] * a;
					sums[to + 2] += data[s + 2] * a;
					sums[to + 3] += a;
					sums[to + 4]++;
				}
			}
		}
		for (let o = y * out.w * 4, i = 0; i < sums.length; o += 4, i += 5) {
			const a = sums[i + 3] || 1;
			out.data[o] = sums[i] / a;
			out.data[o + 1] = sums[i + 1] / a;
			out.data[o + 2] = sums[i + 2] / a;
			out.data[o + 3] = sums[i + 3] / sums[i + 4];
		}
	}
	return out;
}
