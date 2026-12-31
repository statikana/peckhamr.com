/**
 * Rows of pixels as plain numbers, for what mixes neighbors. Where some of it is see-through, colors count
 * by how solid they are there, or what's hidden would bleed in.
 */
export type Line = Float32Array;

/** `w` pixels from `at` on, into `line` from `to` on. `clear`: some are see-through. */
export function load(data: Uint8ClampedArray, at: number, line: Line, to: number, w: number, clear: boolean): void {
	const end = at + w * 4;
	if (!clear) for (; at < end; at++, to++) line[to] = data[at];
	else for (; at < end; at += 4, to += 4) {
		const a = data[at + 3];
		line[to] = (data[at] * a) / 255;
		line[to + 1] = (data[at + 1] * a) / 255;
		line[to + 2] = (data[at + 2] * a) / 255;
		line[to + 3] = a;
	}
}

export function store(line: Line, data: Uint8ClampedArray, at: number, w: number, clear: boolean): void {
	const end = at + w * 4;
	if (!clear) for (let i = 0; at < end; at++, i++) data[at] = line[i];
	else for (let i = 0; at < end; at += 4, i += 4) {
		const a = line[i + 3];
		const k = a > 0.002 ? 255 / a : 0;
		data[at] = line[i] * k;
		data[at + 1] = line[i + 1] * k;
		data[at + 2] = line[i + 2] * k;
		data[at + 3] = a;
	}
}
