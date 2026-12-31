/**
 * The shape of a sound: how loud it is at each moment, one number from 0 to 1 for every `BIN` seconds.
 * It's read from the file once. Each step then changes the shape the way it changes the sound, so a card
 * can show it at once, and silence is found in the same numbers that are shown.
 */
export const BIN = 0.01;
export type Shape = Float32Array;

export const cutOut = (s: Shape, from: number, to: number): Shape => s.slice(Math.round(from / BIN), Math.round(to / BIN));

export function joined(parts: Shape[]): Shape {
	const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) (all.set(p, at), (at += p.length));
	return all;
}
/** Played `rate` times as fast. The loudest of what falls together counts. */
export function faster(s: Shape, rate: number): Shape {
	const out = new Float32Array(Math.max(1, Math.round(s.length / rate)));
	for (let i = 0; i < out.length; i++) {
		const end = Math.min(s.length, Math.max(Math.floor(i * rate) + 1, Math.floor((i + 1) * rate)));
		for (let j = Math.floor(i * rate); j < end; j++) if (s[j] > out[i]) out[i] = s[j];
	}
	return out;
}
export const times = (s: Shape, by: (seconds: number) => number): Shape => s.map((v, i) => v * by(i * BIN));

/**
 * What's left when the pauses are taken out: from and to, in seconds. A pause is quieter than `below` for
 * at least `least` seconds. A little of it stays on both sides, or words would run into each other.
 */
export function withoutPauses(s: Shape, below: number, least: number, duration: number): Array<[number, number]> {
	const edge = Math.min(0.12, least / 3);
	const pauses: Array<[number, number]> = [];
	for (let i = 0; i < s.length; i++) {
		if (s[i] >= below) continue;
		const from = i;
		while (i < s.length && s[i] < below) i++;
		if ((i - from) * BIN < least) continue;
		pauses.push([from ? from * BIN + edge : 0, i < s.length ? i * BIN - edge : duration]);
	}
	const left: Array<[number, number]> = [];
	let at = 0;
	for (const [from, to] of pauses) {
		if (from > at + 0.02) left.push([at, from]);
		at = to;
	}
	if (duration > at + 0.02) left.push([at, duration]);
	return left;
}

/** From samples (mono, whole numbers of 16 bits) at `rate`, `into` a shape from sample `first` on. */
export function read(samples: Int16Array, rate: number, into: Shape, first: number) {
	for (let i = 0; i < samples.length; i++) {
		const at = Math.floor((first + i) / rate / BIN);
		if (at >= into.length) return;
		const v = Math.abs(samples[i]) / 32768;
		if (v > into[at]) into[at] = v;
	}
}
