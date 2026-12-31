/**
 * What's drawn on a picture, as a list of things: the last one is in front. Places are fractions of the
 * picture and sizes go by it, so they hold on the small copy, on the full size and on another picture.
 * Only numbers in here. How it looks is in paint.ts.
 */
import type { Pixels } from '../pixels/pixels.ts';

export interface Place {
	x: number;
	y: number;
}
interface Look {
	color: string;
	/** Thickness, or how large: 1 is the usual one. */
	size: number;
}
export interface Stretch extends Look {
	kind: 'arrow' | 'line';
	from: Place;
	/** The arrow's point. */
	to: Place;
}
export interface Boxed extends Look {
	kind: 'box' | 'oval';
	x: number;
	y: number;
	w: number;
	h: number;
}
export interface Cover extends Omit<Boxed, 'kind'> {
	kind: 'cover';
	way: Way;
}
export type Way = 'solid' | 'blocks' | 'blur';
export interface Stroke extends Look {
	kind: 'pen' | 'marker';
	/** x, y, x, y… */
	points: number[];
}
export interface Text extends Look {
	kind: 'text';
	/** Its top left corner. */
	x: number;
	y: number;
	text: string;
}
export interface Dot extends Look {
	kind: 'dot';
	x: number;
	y: number;
	n: number;
}
export type Shape = Stretch | Boxed | Cover | Stroke | Text | Dot;
export type Kind = Shape['kind'];
/** A size in pixels, and how large a text comes out. That takes a canvas, so it's given to what needs it. */
export type Size = Pick<Pixels, 'w' | 'h'>;
export type Measure = (text: string) => { w: number; h: number };
export interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

export const COLORS = { Red: '#e5342b', Orange: '#f57c00', Yellow: '#ffd60a', Green: '#2a9d4a', Blue: '#1f75e0', Purple: '#8e44d6', Black: '#17151a', White: '#ffffff' };
export const SIZES = { Thin: 0.5, Medium: 1, Thick: 1.8, 'Very thick': 3 };

// ---------------------------------------------------------------- sizes
/** What thickness goes by: the picture's size. A long screenshot counts as if it were about one screen. */
const unit = ({ w, h }: Size) => {
	const short = Math.min(w, h);
	return Math.sqrt(short * Math.min(Math.max(w, h), short * 2.2));
};
const BASE: Record<Kind, number> = { arrow: 0.0075, line: 0.0065, box: 0.0065, oval: 0.0065, pen: 0.0065, marker: 0.026, text: 0.036, dot: 0.02, cover: 0.013 };
/** In the picture's pixels: how thick a line is, how high letters are, a dot's radius, the blocks of a cover. */
export const thickness = (s: Pick<Shape, 'kind' | 'size'>, picture: Size) => Math.max(1.5, unit(picture) * BASE[s.kind] * s.size);
/** A tiny picture's letters would be too small to read, whatever its size. */
export const letters = (s: Pick<Text, 'size'>, picture: Size) => Math.max(9, thickness({ kind: 'text', size: s.size }, picture));

// ---------------------------------------------------------------- made usable
export const MOST_SHAPES = 500;
const MOST_NUMBERS = 4000;
export const MOST_TEXT = 2000;
const round = (n: number) => Math.round(n * 1e4) / 1e4;
/** A little outside is fine: an arrow can come from there. */
const place = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? round(Math.min(2, Math.max(-1, v))) : null);
const spot = (v: unknown): Place | null => {
	const [x, y] = [place((v as Place | null)?.x), place((v as Place | null)?.y)];
	return x === null || y === null ? null : { x, y };
};

function cleanShape(raw: unknown): Shape | null {
	if (!raw || typeof raw !== 'object') return null;
	const r = raw as Record<string, unknown>;
	const look: Look = {
		color: typeof r.color === 'string' && /^#[0-9a-f]{6}$/i.test(r.color) ? r.color.toLowerCase() : COLORS.Red,
		size: typeof r.size === 'number' && Number.isFinite(r.size) ? round(Math.min(12, Math.max(0.2, r.size))) : 1
	};
	const at = spot(r);
	switch (r.kind) {
		case 'arrow':
		case 'line': {
			const [from, to] = [spot(r.from), spot(r.to)];
			return from && to && { kind: r.kind, from, to, ...look };
		}
		case 'box':
		case 'oval':
		case 'cover': {
			const [w, h] = [place(r.w), place(r.h)];
			if (!at || !w || !h || w < 0 || h < 0) return null;
			const rect = { ...at, w, h, ...look };
			return r.kind === 'cover' ? { kind: 'cover', way: r.way === 'blocks' || r.way === 'blur' ? r.way : 'solid', ...rect } : { kind: r.kind, ...rect };
		}
		case 'pen':
		case 'marker': {
			if (!Array.isArray(r.points)) return null;
			const points = r.points.slice(0, MOST_NUMBERS).map(place);
			return points.length < 2 || points.length % 2 || points.includes(null) ? null : { kind: r.kind, points: points as number[], ...look };
		}
		case 'text': {
			const text = typeof r.text === 'string' ? r.text.replace(/\r\n?/g, '\n').slice(0, MOST_TEXT) : '';
			return at && text.trim() ? { kind: 'text', ...at, text, ...look } : null;
		}
		case 'dot':
			return at && { kind: 'dot', ...at, n: typeof r.n === 'number' && r.n > 0 ? r.n : MOST_SHAPES, ...look };
	}
	return null;
}
/** A list from anywhere, a stranger's link included. */
export const cleanShapes = (raw: unknown): Shape[] => (Array.isArray(raw) ? counted(raw.slice(0, MOST_SHAPES).flatMap((s) => cleanShape(s) ?? [])) : []);

/** Dots are 1, 2, 3 in the order they were made, whichever is in front, and without a gap. */
export function counted(shapes: Shape[]): Shape[] {
	const dots = shapes.filter((s) => s.kind === 'dot').sort((a, b) => a.n - b.n);
	return shapes.map((s) => {
		const n = s.kind === 'dot' ? dots.indexOf(s) + 1 : 0;
		return s.kind === 'dot' && s.n !== n ? { ...s, n } : s;
	});
}

// ---------------------------------------------------------------- where things are
/** Around what's meant to be seen of it, in fractions. Not counting how thick its line is. */
export function boxOf(s: Shape, picture: Size, measure: Measure): Rect {
	if ('w' in s) return { x: s.x, y: s.y, w: s.w, h: s.h };
	if (s.kind === 'text') {
		const [m, high] = [measure(s.text), letters(s, picture)];
		return { x: s.x, y: s.y, w: (m.w * high) / picture.w, h: (m.h * high) / picture.h };
	}
	if (s.kind === 'dot') {
		const r = thickness(s, picture);
		return { x: s.x - r / picture.w, y: s.y - r / picture.h, w: (2 * r) / picture.w, h: (2 * r) / picture.h };
	}
	const all = 'from' in s ? [s.from.x, s.from.y, s.to.x, s.to.y] : s.points;
	const [xs, ys] = [all.filter((_, i) => i % 2 === 0), all.filter((_, i) => i % 2)];
	const [x, y] = [Math.min(...xs), Math.min(...ys)];
	return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
/** How far its drawing goes past that, in the picture's pixels. */
export const margin = (s: Shape, picture: Size) => (s.kind === 'cover' ? 1 : s.kind === 'text' ? letters(s, picture) * 0.3 : thickness(s, picture) * (s.kind === 'arrow' ? 3 : s.kind === 'dot' ? 0.4 : 1)) + 2;

/** From a point to a line between two others. */
function away(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
	const [dx, dy] = [bx - ax, by - ay];
	const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
	return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}
/** Whether it's touched there, with `reach` pixels to spare. The middle of an empty box isn't the box. */
export function touches(s: Shape, at: Place, picture: Size, reach: number, measure: Measure): boolean {
	const { w, h } = picture;
	const [x, y] = [at.x * w, at.y * h];
	const near = reach + ('w' in s || s.kind === 'text' || s.kind === 'dot' ? 0 : thickness(s, picture) / 2);
	if ('from' in s) return away(x, y, s.from.x * w, s.from.y * h, s.to.x * w, s.to.y * h) <= near;
	if ('points' in s) {
		const p = s.points;
		if (p.length === 2) return Math.hypot(x - p[0] * w, y - p[1] * h) <= near;
		for (let i = 0; i + 3 < p.length; i += 2) if (away(x, y, p[i] * w, p[i + 1] * h, p[i + 2] * w, p[i + 3] * h) <= near) return true;
		return false;
	}
	const box = boxOf(s, picture, measure);
	const [rx, ry] = [(box.w * w) / 2, (box.h * h) / 2];
	const [dx, dy] = [Math.abs(x - box.x * w - rx), Math.abs(y - box.y * h - ry)];
	const edge = near + thickness(s, picture) / 2;
	if (s.kind === 'oval') {
		// About how far from its line, measured towards the middle.
		const far = Math.hypot(dx / (rx || 1), dy / (ry || 1));
		return Math.abs(far - 1) * Math.min(rx, ry) <= edge;
	}
	if (s.kind === 'box') return dx <= rx + edge && dy <= ry + edge && (dx >= rx - edge || dy >= ry - edge);
	return dx <= rx + near && dy <= ry + near;
}
/** The one in front that's touched there; -1 for none. */
export const topAt = (shapes: Shape[], at: Place, picture: Size, reach: number, measure: Measure) => shapes.findLastIndex((s) => touches(s, at, picture, reach, measure));

// ---------------------------------------------------------------- changes
/** Moved, but its middle stays on the picture: it could never be fetched back otherwise. */
export function moved(s: Shape, dx: number, dy: number, picture: Size, measure: Measure): Shape {
	const box = boxOf(s, picture, measure);
	const held = (middle: number, by: number) => Math.min(1 - middle, Math.max(-middle, by));
	const [x, y] = [held(box.x + box.w / 2, dx), held(box.y + box.h / 2, dy)];
	const by = (p: Place): Place => ({ x: round(p.x + x), y: round(p.y + y) });
	if ('from' in s) return { ...s, from: by(s.from), to: by(s.to) };
	if ('points' in s) return { ...s, points: s.points.map((v, i) => round(v + (i % 2 ? y : x))) };
	return { ...s, ...by(s) };
}

export type Handle = 'from' | 'to' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 'e' | 's' | 'w' | 'size';
/** Where it can be taken hold of. Sides only where there's room for them, `room` being that of a fingertip. */
export function handlesOf(s: Shape, picture: Size, room: number, measure: Measure): Array<{ name: Handle } & Place> {
	if ('from' in s) return [{ name: 'from', ...s.from }, { name: 'to', ...s.to }];
	if ('points' in s) return [];
	const { x, y, w, h } = boxOf(s, picture, measure);
	if (!('w' in s)) return [{ name: 'size', x: x + w, y: y + h }];
	const corners = [{ name: 'nw' as const, x, y }, { name: 'ne' as const, x: x + w, y }, { name: 'sw' as const, x, y: y + h }, { name: 'se' as const, x: x + w, y: y + h }];
	return [
		...corners,
		...(w * picture.w > room * 3 ? [{ name: 'n' as const, x: x + w / 2, y }, { name: 's' as const, x: x + w / 2, y: y + h }] : []),
		...(h * picture.h > room * 3 ? [{ name: 'w' as const, x, y: y + h / 2 }, { name: 'e' as const, x: x + w, y: y + h / 2 }] : [])
	];
}

/** With Shift: level, upright or halfway in between. */
export function straight(from: Place, to: Place, { w, h }: Size): Place {
	const [dx, dy] = [(to.x - from.x) * w, (to.y - from.y) * h];
	const step = Math.PI / 4;
	const angle = Math.round(Math.atan2(dy, dx) / step) * step;
	const long = dx * Math.cos(angle) + dy * Math.sin(angle);
	return { x: from.x + (Math.cos(angle) * long) / w, y: from.y + (Math.sin(angle) * long) / h };
}
/** The box between two corners. `even` makes its sides the same. */
export function between(a: Place, b: Place, { w, h }: Size, even = false): Rect {
	let [dx, dy] = [b.x - a.x, b.y - a.y];
	if (even) {
		const side = Math.max(Math.abs(dx) * w, Math.abs(dy) * h);
		[dx, dy] = [((dx < 0 ? -1 : 1) * side) / w, ((dy < 0 ? -1 : 1) * side) / h];
	}
	return { x: round(Math.min(a.x, a.x + dx)), y: round(Math.min(a.y, a.y + dy)), w: round(Math.abs(dx)), h: round(Math.abs(dy)) };
}

/** `s` as it was when its handle was taken, with that handle here now. */
export function pulled(s: Shape, handle: Handle, to: Place, picture: Size, even: boolean, measure: Measure): Shape {
	if ('from' in s) {
		if (handle !== 'from' && handle !== 'to') return s;
		const end = even ? straight(handle === 'to' ? s.from : s.to, to, picture) : to;
		return { ...s, [handle]: { x: round(end.x), y: round(end.y) } };
	}
	if ('points' in s) return s;
	if (!('w' in s)) {
		const box = boxOf(s, picture, measure);
		const from = s.kind === 'dot' ? s : box;
		const was = Math.hypot((box.x + box.w - from.x) * picture.w, (box.y + box.h - from.y) * picture.h);
		const is = Math.hypot(Math.max(0, to.x - from.x) * picture.w, Math.max(0, to.y - from.y) * picture.h);
		return { ...s, size: round(Math.min(12, Math.max(0.3, (s.size * is) / was))) };
	}
	const [left, right, top, bottom] = [s.x, s.x + s.w, s.y, s.y + s.h];
	const corner = { x: handle.includes('w') ? to.x : handle.includes('e') ? to.x : right, y: handle.includes('n') ? to.y : handle.includes('s') ? to.y : bottom };
	const fixed = { x: handle.includes('w') ? right : left, y: handle.includes('n') ? bottom : top };
	const rect = between(fixed, corner, picture, even && handle.length === 2);
	return { ...s, ...rect, w: Math.max(0.0005, rect.w), h: Math.max(0.0005, rect.h) };
}

// ---------------------------------------------------------------- by hand
/** A finger's trembling taken out: each point goes halfway to its neighbors, twice. The ends stay. */
export function smooth(points: number[]): number[] {
	let p = points;
	for (let round = 0; round < 2; round++) p = p.map((v, i) => (i < 2 || i > p.length - 3 ? v : (p[i - 2] + 2 * v + p[i + 2]) / 4));
	return p;
}
/** Without the points that make no difference: none that's left out is further than `off` pixels from the line. */
export function fewer(points: number[], { w, h }: Size, off: number): number[] {
	const last = points.length / 2 - 1;
	const keep = new Set([0, last]);
	const todo = [[0, last]];
	for (let part = todo.pop(); part; part = todo.pop()) {
		const [a, b] = part;
		let [far, at] = [off, -1];
		for (let i = a + 1; i < b; i++) {
			const d = away(points[i * 2] * w, points[i * 2 + 1] * h, points[a * 2] * w, points[a * 2 + 1] * h, points[b * 2] * w, points[b * 2 + 1] * h);
			if (d > far) [far, at] = [d, i];
		}
		if (at > 0) (keep.add(at), todo.push([a, at], [at, b]));
	}
	return [...keep].sort((a, b) => a - b).flatMap((i) => [round(points[i * 2]), round(points[i * 2 + 1])]);
}

/** Breaks a line that's wider than there's room for, at its last space. Letters stay where they are in the text, so the cursor does too. */
export function broken(text: string, most: number, wide: (line: string) => number): string {
	return text
		.split('\n')
		.flatMap((line) => {
			const out: string[] = [];
			while (wide(line) > most) {
				let at = line.lastIndexOf(' ');
				while (at > 0 && wide(line.slice(0, at)) > most) at = line.lastIndexOf(' ', at - 1);
				if (at <= 0 || at === line.length - 1) break;
				out.push(line.slice(0, at));
				line = line.slice(at + 1);
			}
			return [...out, line];
		})
		.join('\n');
}
