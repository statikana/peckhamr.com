/**
 * Draws what's marked up. The stage, the small pictures and the saved file all go through `paint`, so what
 * shows is what's saved: only the number of pixels differs.
 */
import { canvasOf, context, drawn, type AnyCanvas } from '../engine/canvas.ts';
import { cut } from '../pixels/cut.ts';
import { gauss } from '../pixels/gauss.ts';
import { blank, hexOf, rgbOf, type Pixels } from '../pixels/pixels.ts';
import { resized } from '../pixels/resize.ts';
import { FONT } from './font.ts';
import { boxOf, letters, margin, thickness, type Cover, type Dot, type Measure, type Rect, type Shape, type Size, type Stretch, type Text } from './shapes.ts';

export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

// ---------------------------------------------------------------- text
/** Text is laid out at this size and drawn larger or smaller, or its width would jump with the size. */
const EM = 100;
const LINE = 1.2;
const setFont = (ctx: Ctx) => (ctx.font = `650 ${EM}px ${FONT}`);
let ruler: Ctx | undefined;
/** For letters that are 1 high. */
export const measure: Measure = (text) => {
	ruler ??= context(canvasOf(1, 1));
	setFont(ruler);
	const lines = text.split('\n');
	return { w: Math.max(0.3, ...lines.map((l) => ruler!.measureText(l).width / EM)), h: lines.length * LINE };
};

const light = (hex: string) => {
	const [r, g, b] = rgbOf(hex);
	return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
};
/** What stands out from this color. */
const against = (hex: string) => (light(hex) > 0.62 ? '#17151a' : '#ffffff');

function paintText(ctx: Ctx, s: Text, x: number, y: number, high: number) {
	ctx.translate(x, y);
	ctx.scale(high / EM, high / EM);
	setFont(ctx);
	ctx.textBaseline = 'alphabetic';
	ctx.lineJoin = 'round';
	ctx.lineWidth = EM * 0.16;
	ctx.strokeStyle = against(s.color);
	ctx.fillStyle = s.color;
	const lines = s.text.split('\n').map((line, i) => [line, EM * (i * LINE + 0.95)] as const);
	for (const [line, at] of lines) ctx.strokeText(line, 0, at);
	for (const [line, at] of lines) ctx.fillText(line, 0, at);
}
function paintDot(ctx: Ctx, s: Dot, x: number, y: number, r: number) {
	ctx.translate(x, y);
	ctx.scale(r, r);
	ctx.beginPath();
	ctx.arc(0, 0, 1.12, 0, 7);
	ctx.fillStyle = against(s.color);
	ctx.fill();
	ctx.beginPath();
	ctx.arc(0, 0, 1, 0, 7);
	ctx.fillStyle = s.color;
	ctx.fill();
	const n = `${s.n}`;
	const high = [1.35, 1.1, 0.8][n.length - 1];
	ctx.scale(high / EM, high / EM);
	setFont(ctx);
	ctx.textAlign = 'center';
	ctx.textBaseline = 'alphabetic';
	ctx.fillStyle = against(s.color);
	// Figures are 0.73 high.
	ctx.fillText(n, 0, EM * 0.365);
}

// ---------------------------------------------------------------- lines
/** One outline, so nothing overlaps. Its tip is exactly where it points. */
function paintArrow(ctx: Ctx, [ax, ay]: number[], [bx, by]: number[], thick: number) {
	const long = Math.hypot(bx - ax, by - ay);
	if (!long) return;
	const head = Math.min(thick * 4.4, long * 0.75);
	const wide = head * 0.44;
	const half = Math.min(thick / 2, wide * 0.6);
	const neck = long - head * 0.84;
	ctx.translate(ax, ay);
	ctx.rotate(Math.atan2(by - ay, bx - ax));
	ctx.beginPath();
	ctx.arc(0, 0, half, Math.PI / 2, -Math.PI / 2);
	for (const [x, y] of [[neck, -half], [long - head, -wide], [long, 0], [long - head, wide], [neck, half]]) ctx.lineTo(x, y);
	ctx.closePath();
	ctx.fill();
}
/** Through every point, round the corners. */
function curve(ctx: Ctx, p: number[], w: number, h: number) {
	const at = (i: number) => [p[i * 2] * w, p[i * 2 + 1] * h];
	const last = p.length / 2 - 1;
	ctx.beginPath();
	ctx.moveTo(p[0] * w, p[1] * h);
	if (!last) ctx.lineTo(p[0] * w + 0.01, p[1] * h);
	for (let i = 0; i < last; i++) {
		const [a, b, c, d] = [at(Math.max(0, i - 1)), at(i), at(i + 1), at(Math.min(last, i + 2))];
		// How far a bend may reach goes by the shorter side, or it would swing out next to a long one.
		const reach = Math.hypot(c[0] - b[0], c[1] - b[1]) / 3;
		const lean = (from: number[], to: number[]) => {
			const l = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
			return [((to[0] - from[0]) / l) * reach, ((to[1] - from[1]) / l) * reach];
		};
		const [out, into] = [lean(a, c), lean(b, d)];
		ctx.bezierCurveTo(b[0] + out[0], b[1] + out[1], c[0] - into[0], c[1] - into[1], c[0], c[1]);
	}
}
/** A highlighter is pale: a dark one would hide what it's meant to show. */
function pale(hex: string): string {
	let rgb: number[] = rgbOf(hex);
	while (light(hexOf(rgb[0], rgb[1], rgb[2])) < 0.62) rgb = rgb.map((c) => c + (255 - c) * 0.12 + 1);
	return hexOf(rgb[0], rgb[1], rgb[2]);
}

// ---------------------------------------------------------------- covers
/** Whole pixels, and all of those it touches: at half a pixel something would still show through. */
const whole = (r: Rect, { w, h }: Size): Rect => {
	const [x, y] = [Math.floor(r.x * w), Math.floor(r.y * h)];
	return { x, y, w: Math.max(1, Math.ceil((r.x + r.w) * w) - x), h: Math.max(1, Math.ceil((r.y + r.h) * h) - y) };
};
/** The mean of what's in each block. */
function blocks(p: Pixels, cols: number, rows: number): Pixels {
	const out = blank(cols, rows);
	const ends = (n: number, all: number) => Array.from({ length: n + 1 }, (_, i) => Math.round((i * all) / n));
	const [xs, ys] = [ends(cols, p.w), ends(rows, p.h)];
	for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
		const sum = [0, 0, 0, 0];
		for (let y = ys[row]; y < ys[row + 1]; y++) for (let i = (y * p.w + xs[col]) * 4, end = (y * p.w + xs[col + 1]) * 4; i < end; i += 4) {
			const a = p.data[i + 3];
			sum[0] += p.data[i] * a;
			sum[1] += p.data[i + 1] * a;
			sum[2] += p.data[i + 2] * a;
			sum[3] += a;
		}
		const [a, n] = [sum[3] || 1, (ys[row + 1] - ys[row]) * (xs[col + 1] - xs[col])];
		out.data.set([sum[0] / a, sum[1] / a, sum[2] / a, sum[3] / n], (row * cols + col) * 4);
	}
	return out;
}
/**
 * What a cover in blocks or blurred shows instead: a picture of a few pixels, to be drawn larger. It's made
 * only of what's inside it. Nothing for a solid one.
 */
export function patchOf(s: Cover, picture: Pixels, full: Size): AnyCanvas | null {
	if (s.way === 'solid') return null;
	const r = whole(s, picture);
	const [x, y] = [Math.max(0, r.x), Math.max(0, r.y)];
	const [w, h] = [Math.min(picture.w, r.x + r.w) - x, Math.min(picture.h, r.y + r.h) - y];
	if (w < 1 || h < 1) return null;
	const inside = cut(picture, x, y, w, h);
	const side = thickness(s, full) * (picture.w / full.w) * (s.way === 'blur' ? 1 : 1.5);
	if (s.way === 'blocks') return drawn(blocks(inside, Math.min(w, Math.ceil(w / side)), Math.min(h, Math.ceil(h / side))));
	// A strong blur leaves nothing that takes many pixels to show.
	const k = Math.min(1, 5 / side);
	const small = resized(inside, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
	const own = small.data === picture.data ? { ...small, data: small.data.slice() } : small;
	gauss(own, side * k);
	return drawn(own);
}
function paintCover(ctx: Ctx, s: Cover, to: Size, patch: AnyCanvas | null, clear: Clear) {
	const r = whole(s, to);
	if (!patch) {
		ctx.fillStyle = s.color;
		return ctx.fillRect(r.x, r.y, r.w, r.h);
	}
	const [x, y] = [Math.max(0, r.x), Math.max(0, r.y)];
	const [w, h] = [Math.min(to.w, r.x + r.w) - x, Math.min(to.h, r.y + r.h) - y];
	// First everything goes, or it would show through where the patch is see-through.
	clear(x, y, w, h);
	ctx.imageSmoothingEnabled = s.way === 'blur';
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(patch, x, y, w, h);
}

// ---------------------------------------------------------------- all of it
type Clear = (x: number, y: number, w: number, h: number) => void;
export interface Sheet {
	/** The whole picture's size on this canvas. Its corner is at 0, 0. */
	to: Size;
	/** Its real size, which thickness goes by. */
	full: Size;
	patch(s: Cover): AnyCanvas | null;
	/** Takes away what's there. The stage puts its squares there instead. */
	clear?: Clear;
}
export function paint(ctx: Ctx, shapes: Shape[], { to, full, patch, clear = (x, y, w, h) => ctx.clearRect(x, y, w, h) }: Sheet) {
	const { w, h } = to;
	const k = w / full.w;
	for (const s of shapes) {
		const thick = thickness(s, full) * k;
		ctx.save();
		ctx.lineWidth = thick;
		ctx.lineCap = ctx.lineJoin = 'round';
		ctx.strokeStyle = ctx.fillStyle = s.color;
		if (s.kind === 'cover') paintCover(ctx, s, to, patch(s), clear);
		else if (s.kind === 'text') paintText(ctx, s, s.x * w, s.y * h, letters(s, full) * k);
		else if (s.kind === 'dot') paintDot(ctx, s, s.x * w, s.y * h, thick);
		else if ('from' in s) paintStretch(ctx, s, to, thick);
		else if ('points' in s) {
			curve(ctx, s.points, w, h);
			if (s.kind === 'marker') {
				ctx.strokeStyle = pale(s.color);
				ctx.globalCompositeOperation = 'multiply';
				ctx.stroke();
				// On something dark that does nothing at all, so a little light goes on too.
				ctx.globalCompositeOperation = 'screen';
				ctx.globalAlpha = 0.28;
			}
			ctx.stroke();
		} else {
			ctx.beginPath();
			if (s.kind === 'oval') ctx.ellipse((s.x + s.w / 2) * w, (s.y + s.h / 2) * h, (s.w * w) / 2, (s.h * h) / 2, 0, 0, 7);
			else ctx.rect(s.x * w, s.y * h, s.w * w, s.h * h);
			ctx.stroke();
		}
		ctx.restore();
	}
}
function paintStretch(ctx: Ctx, s: Stretch, { w, h }: Size, thick: number) {
	const [a, b] = [[s.from.x * w, s.from.y * h], [s.to.x * w, s.to.y * h]];
	if (s.kind === 'arrow') return paintArrow(ctx, a, b, thick);
	ctx.beginPath();
	ctx.moveTo(a[0], a[1]);
	ctx.lineTo(b[0], b[1]);
	ctx.stroke();
}

/** Pixels that are worked on at once: a phone has no canvas for all of a photo next to the photo itself. */
const AT_ONCE = 4_000_000;
/** Into the picture's own pixels. Only where something is drawn, so the rest stays exactly as it was. */
export function stamp(p: Pixels, shapes: Shape[], full: Size) {
	// All of them first: they show the picture as it was, and the drawing below goes piece by piece.
	const patches = new Map(shapes.map((s) => [s, s.kind === 'cover' ? patchOf(s, p, full) : null]));
	const k = p.w / full.w;
	const edges = shapes.map((s) => {
		const [box, more] = [boxOf(s, full, measure), margin(s, full) * k];
		return [box.x * p.w - more, box.y * p.h - more, (box.x + box.w) * p.w + more, (box.y + box.h) * p.h + more];
	});
	const edge = (i: number, most: number, by: typeof Math.min) => Math.min(most, Math.max(0, Math.round(edges.map((e) => e[i]).reduce((a, b) => by(a, b)))));
	const [left, top, right, bottom] = [edge(0, p.w, Math.min), edge(1, p.h, Math.min), edge(2, p.w, Math.max), edge(3, p.h, Math.max)];
	const w = right - left;
	if (w < 1 || bottom <= top) return;
	const rows = Math.max(1, Math.min(bottom - top, Math.floor(AT_ONCE / w)));
	const ctx = context(canvasOf(w, rows));
	for (let y = top; y < bottom; y += rows) {
		const n = Math.min(rows, bottom - y);
		ctx.putImageData(new ImageData(cut(p, left, y, w, n).data, w, n), 0, 0);
		ctx.save();
		ctx.translate(-left, -y);
		paint(ctx, shapes, { to: p, full, patch: (s) => patches.get(s) ?? null });
		ctx.restore();
		const { data } = ctx.getImageData(0, 0, w, n);
		for (let row = 0; row < n; row++) p.data.set(data.subarray(row * w * 4, (row + 1) * w * 4), ((y + row) * p.w + left) * 4);
	}
}
