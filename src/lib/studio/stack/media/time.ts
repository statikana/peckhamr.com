/**
 * Which moment of the file comes when. After any number of cuts, speeds and turns it's a row of pieces,
 * each a stretch of the file played at some rate. The player, the cards and the subtitles go by it.
 */
export interface Piece {
	/** Seconds in the file. `to` is before `from` where it runs backwards. */
	from: number;
	to: number;
	/** How many seconds of the file go by in one. */
	rate: number;
}
const lasts = (p: Piece) => Math.abs(p.to - p.from) / p.rate;
export const lengthOf = (pieces: Piece[]) => pieces.reduce((n, p) => n + lasts(p), 0);

/** Only what's between these two moments. */
export function between(pieces: Piece[], from: number, to: number): Piece[] {
	const out: Piece[] = [];
	let at = 0;
	for (const p of pieces) {
		const long = lasts(p);
		const [a, b] = [Math.max(0, from - at), Math.min(long, to - at)];
		const way = p.to < p.from ? -1 : 1;
		if (b - a > 1e-6) out.push({ from: p.from + way * a * p.rate, to: p.from + way * b * p.rate, rate: p.rate });
		at += long;
	}
	return out;
}
export const faster = (pieces: Piece[], rate: number) => pieces.map((p) => ({ ...p, rate: p.rate * rate }));
export const backwards = (pieces: Piece[]) => pieces.map((p) => ({ ...p, from: p.to, to: p.from })).reverse();

/** The moment of the file that's there after `t` seconds, and in which piece. */
export function inFile(pieces: Piece[], t: number): { at: number; piece: number } {
	let left = Math.max(0, t);
	for (const [piece, p] of pieces.entries()) {
		const long = lasts(p);
		if (left < long || piece === pieces.length - 1) return { at: p.from + (p.to < p.from ? -1 : 1) * Math.min(left, long) * p.rate, piece };
		left -= long;
	}
	return { at: 0, piece: 0 };
}
/** When a stretch of the file comes up. It can be gone, or be there in several parts. */
export function whenIs(pieces: Piece[], from: number, to: number): Array<[number, number]> {
	const out: Array<[number, number]> = [];
	let at = 0;
	for (const p of pieces) {
		const [low, high] = [Math.max(from, Math.min(p.from, p.to)), Math.min(to, Math.max(p.from, p.to))];
		if (high > low) {
			const start = at + (p.to < p.from ? p.from - high : low - p.from) / p.rate;
			out.push([start, start + (high - low) / p.rate]);
		}
		at += lasts(p);
	}
	return out;
}

/** "1:05.3", "1:02:03". What's typed can also be only seconds. */
export function clock(seconds: number, places = 1): string {
	const s = Math.max(0, Number(seconds.toFixed(places)));
	const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)];
	const rest = (s % 60).toFixed(places).padStart(places ? 3 + places : 2, '0');
	return h ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`;
}
export function seconds(typed: string): number | null {
	const parts = typed.trim().replace(',', '.').split(':');
	if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d*)?$|^\.\d+$/.test(p))) return null;
	return parts.reduce((n, p) => n * 60 + Number(p), 0);
}
