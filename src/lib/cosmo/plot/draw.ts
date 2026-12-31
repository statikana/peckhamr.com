import { around, day, part, show, ticks, valueAt, type Range, type Tick } from './axis.ts';
import { place, reach, thinLine, thinPoints, type Plot, type Series } from './series.ts';

/** Draws a plot, on a canvas for the screen and as an SVG to save: the same strokes for both, so they look alike. */

/**
 * The site's hues in steps for thin lines, in an order that keeps neighbors apart for color-blind eyes too
 * (checked with the dataviz skill's validate_palette.js). After the eighth they're gray: more colors than
 * that can't be told apart, and the legend still shows one alone.
 */
const LIGHT = ['#0a80b5', '#d9621e', '#6851a8', '#ad8300', '#3f63c4', '#cc3563', '#b0509f', '#2f9a5d'];
const DARK = ['#2fa3c4', '#d9743f', '#8f7fe0', '#b98f14', '#5b86e0', '#e8507a', '#c76bb8', '#4fa85f'];
const OTHERS = '#8a8486';

export interface Look {
	text: string;
	muted: string;
	grid: string;
	surface: string;
	colors: string[];
	font: string;
}
/** For a report or a slide, whatever the theme on screen is. */
export const PAPER: Look = { text: '#1c1a1c', muted: '#4d484c', grid: '#e2dfe0', surface: '#ffffff', colors: LIGHT, font: 'Helvetica, Arial, sans-serif' };
export function lookOf(el: Element): Look {
	const css = getComputedStyle(el);
	const v = (name: string) => css.getPropertyValue(name).trim();
	return { text: v('--mp-text'), muted: v('--mp-text-muted'), grid: v('--mp-border'), surface: v('--mp-bg-elevated'), colors: document.documentElement.dataset.theme === 'dark' ? DARK : LIGHT, font: css.fontFamily };
}
export const colorOf = (slot: number, look: Look) => look.colors[slot] ?? OTHERS;

interface Style {
	fill?: string;
	stroke?: string;
	width?: number;
	alpha?: number;
}
interface Words {
	size: number;
	fill: string;
	anchor?: 'start' | 'middle' | 'end';
	/** Degrees. */
	turn?: number;
	bold?: boolean;
}
export interface Pen {
	path(d: string, style: Style): void;
	text(text: string, x: number, y: number, words: Words): void;
	/** Only what's in this box is drawn. */
	within(x: number, y: number, w: number, h: number, draw: () => void): void;
}

export function canvasPen(ctx: CanvasRenderingContext2D, font: string): Pen {
	ctx.lineJoin = ctx.lineCap = 'round';
	return {
		path(d, { fill, stroke, width = 1, alpha = 1 }) {
			const p = new Path2D(d);
			ctx.globalAlpha = alpha;
			if (fill) (ctx.fillStyle = fill), ctx.fill(p);
			if (stroke) (ctx.strokeStyle = stroke), (ctx.lineWidth = width), ctx.stroke(p);
			ctx.globalAlpha = 1;
		},
		text(text, x, y, { size, fill, anchor = 'start', turn = 0, bold }) {
			ctx.save();
			ctx.translate(x, y);
			if (turn) ctx.rotate((turn * Math.PI) / 180);
			ctx.font = `${bold ? '600 ' : ''}${size}px ${font}`;
			ctx.fillStyle = fill;
			ctx.textAlign = anchor === 'middle' ? 'center' : anchor;
			ctx.fillText(text, 0, 0);
			ctx.restore();
		},
		within(x, y, w, h, draw) {
			ctx.save();
			ctx.beginPath();
			ctx.rect(x, y, w, h);
			ctx.clip();
			draw();
			ctx.restore();
		}
	};
}

/** Names of columns come from the file, so they're escaped, and characters XML can't have are left out. */
const safe = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function svgPen(width: number, height: number, look: Look) {
	const out: string[] = [];
	let clips = 0;
	const pen: Pen = {
		path: (d, { fill, stroke, width = 1, alpha = 1 }) => void out.push(`<path d="${d}" fill="${fill ?? 'none'}"${stroke ? ` stroke="${stroke}" stroke-width="${width}"` : ''}${alpha < 1 ? ` opacity="${alpha}"` : ''}/>`),
		text: (text, x, y, { size, fill, anchor = 'start', turn, bold }) => void out.push(`<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${size}" fill="${fill}" text-anchor="${anchor}"${bold ? ' font-weight="600"' : ''}${turn ? ` transform="rotate(${turn} ${x.toFixed(1)} ${y.toFixed(1)})"` : ''}>${safe(text)}</text>`),
		within(x, y, w, h, draw) {
			const id = `in${++clips}`;
			out.push(`<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath><g clip-path="url(#${id})">`);
			draw();
			out.push('</g>');
		}
	};
	return {
		pen,
		done: () => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${safe(look.font)}" stroke-linejoin="round" stroke-linecap="round"><rect width="${width}" height="${height}" fill="${look.surface}"/>${out.join('\n')}</svg>`
	};
}

// ---------------------------------------------------------------- where everything goes
export interface Frame {
	/** The box the data is in. */
	left: number;
	top: number;
	width: number;
	height: number;
	x: Range;
	y: Range;
	logY: boolean;
	xTicks: Tick[];
	yTicks: Tick[];
	/** The names under the axis stand at an angle. */
	turned: boolean;
	size: number;
	legend: Array<{ series: Series; x: number; y: number }>;
	more: number;
}
export type Measure = (text: string, size: number) => number;

const cutTo = (text: string, width: number, size: number, measure: Measure) => {
	if (measure(text, size) <= width) return text;
	let n = text.length;
	while (n > 1 && measure(`${text.slice(0, n)}…`, size) > width) n--;
	return `${text.slice(0, n)}…`;
};

/** Where the ends of both axes are, before anyone zooms. */
export function whole(plot: Plot, shown: Series[], logY: boolean, x?: Range): { x: Range; y: Range } | null {
	const r = reach(plot, shown, x);
	if (!r) return null;
	const stands = plot.kind === 'bars' || plot.kind === 'histogram';
	const wide: Range = plot.bands ? [-0.5, plot.bands.length - 0.5] : plot.kind === 'histogram' ? (plot.xScale === 'log' ? [r.x[0] / Math.sqrt(plot.bin), r.x[1] * Math.sqrt(plot.bin)] : [r.x[0] - plot.bin / 2, r.x[1] + plot.bin / 2]) : plot.xScale === 'log' ? around(...r.x, 'log') : r.x[0] === r.x[1] ? [r.x[0] - 1, r.x[1] + 1] : [r.x[0] - (r.x[1] - r.x[0]) * 0.02, r.x[1] + (r.x[1] - r.x[0]) * 0.02];
	return { x: x ?? wide, y: around(...r.y, logY ? 'log' : 'linear', stands) };
}

export function frameOf(plot: Plot, shown: Series[], { x, y }: { x: Range; y: Range }, logY: boolean, w: number, h: number, measure: Measure, legend = false): Frame {
	const size = w < 500 ? 11 : 12;
	const f: Frame = { left: 0, top: 10, width: 0, height: 0, x, y, logY, xTicks: [], yTicks: [], turned: false, size, legend: [], more: 0 };
	if (legend && shown.length > 1) {
		let [lx, ly] = [16, 22];
		for (const series of shown) {
			const room = measure(cutTo(series.name, 220, size, measure), size) + 40;
			if (lx + room > w - 10) [lx, ly] = [16, ly + 20];
			if (ly > 90) {
				f.more = shown.length - f.legend.length;
				break;
			}
			f.legend.push({ series, x: lx, y: ly });
			lx += room;
		}
		f.top = ly + 18;
	}
	let below = size * 3.4;
	for (let turn = 0; turn < 2; turn++) {
		f.height = Math.max(40, h - f.top - below);
		f.yTicks = ticks(y, Math.max(2, f.height / 48), logY ? 'log' : 'linear');
		f.left = Math.ceil(Math.max(0, ...f.yTicks.map((t) => measure(t.text, size))) + 12 + (plot.yName ? size * 1.7 : 0));
		f.width = Math.max(40, w - f.left - 14);
		if (plot.bands) {
			const [from, to] = [Math.max(0, Math.ceil(x[0])), Math.min(plot.bands.length - 1, Math.floor(x[1]))];
			const each = f.width / (x[1] - x[0]);
			const names = plot.bands.slice(from, to + 1).map((n) => cutTo(n, Math.min(120, h * 0.34), size, measure));
			const widest = Math.max(0, ...names.map((n) => measure(n, size)));
			// Numbers may skip some, words stand at an angle first.
			f.turned = widest + 8 > each && !names.every((n) => /^[\d.−\u2009]+$/.test(n));
			const every = Math.max(1, Math.ceil((f.turned ? size * 1.25 : widest + 8) / each));
			f.xTicks = names.map((text, i) => ({ at: from + i, text })).filter((_, i) => i % every === 0);
			below = size * 3.4 + (f.turned ? widest * 0.72 : 0);
		} else {
			for (let n = f.width / 60; n >= 1; n *= 0.75) {
				f.xTicks = ticks(x, n, plot.xScale);
				const ends = f.xTicks.map((t) => [part(t.at, x, plot.xScale) * f.width, measure(t.text, size) / 2] as const);
				if (ends.every(([at, half], i) => !i || at - half > ends[i - 1][0] + ends[i - 1][1] + 10)) break;
			}
		}
	}
	return f;
}

export const across = (f: Frame, plot: Plot) => (v: number) => f.left + part(v, f.x, plot.xScale) * f.width;
export const down = (f: Frame) => (v: number) => f.top + (1 - part(v, f.y, f.logY ? 'log' : 'linear')) * f.height;
export const spot = (f: Frame, plot: Plot, px: number, py: number): [number, number] => [valueAt((px - f.left) / f.width, f.x, plot.xScale), valueAt(1 - (py - f.top) / f.height, f.y, f.logY ? 'log' : 'linear')];

/** Where a series' bar is within its band, and how wide. */
function bar(f: Frame, plot: Plot, i: number, of: number): { from: number; width: number } {
	const band = f.width / (f.x[1] - f.x[0]);
	const gap = band / of > 8 ? 2 : 0;
	const width = Math.max(0.7, Math.min(of === 1 ? 36 : 24, (band * 0.84) / of - gap));
	return { from: (i - of / 2) * (width + gap) + gap / 2, width };
}

const r1 = (n: number) => Math.round(n * 10) / 10;
/** Its data end is a bit round, its foot square. */
function column(x: number, w: number, foot: number, end: number): string {
	const r = Math.min(3, w / 3, Math.abs(foot - end)) * Math.sign(foot - end);
	const q = Math.abs(r);
	return `M${r1(x)} ${r1(foot)}V${r1(end + r)}Q${r1(x)} ${r1(end)} ${r1(x + q)} ${r1(end)}H${r1(x + w - q)}Q${r1(x + w)} ${r1(end)} ${r1(x + w)} ${r1(end + r)}V${r1(foot)}Z`;
}
/** Another shape for each of four, for who can't tell the colors apart. */
export function mark(slot: number, x: number, y: number, r: number): string {
	const [a, b] = [r1(x), r1(y)];
	if (r < 2) return `M${r1(x - r)} ${r1(y - r)}h${r * 2}v${r * 2}h${-r * 2}z`;
	if (slot % 4 === 1) return `M${r1(x - r * 0.9)} ${r1(y - r * 0.9)}h${r1(r * 1.8)}v${r1(r * 1.8)}h${r1(-r * 1.8)}z`;
	if (slot % 4 === 2) return `M${a} ${r1(y - r * 1.2)}l${r1(r * 1.15)} ${r1(r * 2)}h${r1(-r * 2.3)}z`;
	if (slot % 4 === 3) return `M${a} ${r1(y - r * 1.3)}l${r1(r * 1.3)} ${r1(r * 1.3)}l${r1(-r * 1.3)} ${r1(r * 1.3)}l${r1(-r * 1.3)} ${r1(-r * 1.3)}z`;
	return `M${r1(x - r)} ${b}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0z`;
}

export function draw(pen: Pen, plot: Plot, shown: Series[], f: Frame, look: Look, w: number, h: number, measure: Measure) {
	const { size } = f;
	const [px, py] = [across(f, plot), down(f)];
	const [right, bottom] = [f.left + f.width, f.top + f.height];

	for (const { series, x, y } of f.legend) {
		pen.path(mark(series.slot, x + 5, y - size * 0.35, 4.5), { fill: colorOf(series.slot, look) });
		pen.text(cutTo(series.name, 220, size, measure), x + 16, y, { size, fill: look.text });
	}
	if (f.more) pen.text(`and ${f.more} more`, w - 14, f.top - 6, { size, fill: look.muted, anchor: 'end' });

	pen.path(f.yTicks.map((t) => `M${f.left} ${r1(py(t.at))}H${right}`).join(''), { stroke: look.grid });
	for (const t of f.yTicks) pen.text(t.text, f.left - 8, py(t.at) + size * 0.35, { size, fill: look.muted, anchor: 'end' });
	for (const t of f.xTicks) {
		const x = px(t.at);
		if (f.turned) pen.text(t.text, x + 4, bottom + size * 1.2, { size, fill: look.muted, anchor: 'end', turn: -45 });
		// Not over the edge.
		else pen.text(t.text, Math.min(x, w - 3 - measure(t.text, size) / 2), bottom + size * 1.5, { size, fill: look.muted, anchor: 'middle' });
	}
	if (!plot.bands) pen.path(f.xTicks.map((t) => `M${r1(px(t.at))} ${bottom}v4`).join(''), { stroke: look.muted });
	pen.text(cutTo(plot.xName, f.width, size, measure), f.left + f.width / 2, h - size * 0.6, { size, fill: look.text, anchor: 'middle', bold: true });
	if (plot.yName) pen.text(cutTo(plot.yName, f.height, size, measure), size * 1.1, f.top + f.height / 2, { size, fill: look.text, anchor: 'middle', turn: -90, bold: true });

	const foot = f.logY ? bottom : py(0);
	pen.within(f.left, f.top - 5, f.width + 6, f.height + 5, () => {
		for (const [i, s] of shown.entries()) {
			const color = colorOf(s.slot, look);
			const [x, y] = [Float64Array.from(s.x, px), Float64Array.from(s.y, py)];
			let middle = 0;
			if (plot.kind === 'bars') {
				const { from, width } = bar(f, plot, i, shown.length);
				middle = from + width / 2;
				let d = '';
				for (let k = 0; k < x.length; k++) if (!Number.isNaN(y[k]) && x[k] > f.left - 60 && x[k] < right + 60) d += column(x[k] + from, width, foot, y[k]);
				pen.path(d, { fill: color });
			} else if (plot.kind === 'histogram') {
				const half = plot.xScale === 'log' ? Math.sqrt(plot.bin) : plot.bin / 2;
				const edge = (k: number, way: number) => px(plot.xScale === 'log' ? s.x[k] * half ** way : s.x[k] + half * way);
				const gap = edge(0, 1) - edge(0, -1) > 5 ? 1 : 0;
				if (shown.length === 1) pen.path(Array.from(y, (v, k) => (s.y[k] ? column(edge(k, -1) + gap, edge(k, 1) - edge(k, -1) - 2 * gap, foot, v) : '')).join(''), { fill: color });
				else {
					const top = `M${r1(edge(0, -1))} ${r1(foot)}${Array.from(y, (v, k) => `V${r1(v)}H${r1(edge(k, 1))}`).join('')}V${r1(foot)}`;
					pen.path(top, { fill: color, alpha: 0.12 });
					pen.path(top, { stroke: color, width: 2 });
				}
			} else {
				let inSight = 0;
				for (let k = 0; k < x.length; k++) if (x[k] >= f.left && x[k] <= right && !Number.isNaN(y[k])) inSight++;
				const line = plot.kind === 'line';
				if (line) {
					// One more on each side, so it runs on to the edge.
					const [a, b] = [Math.max(0, place(s.x, f.x[0]) - 1), place(s.x, f.x[1]) + 1];
					const p = thinLine(x.subarray(a, b), y.subarray(a, b));
					let d = '';
					let on = false;
					for (let k = 0; k < p.length; k += 2) {
						if (Number.isNaN(p[k])) on = false;
						else (d += `${on ? 'L' : 'M'}${r1(p[k])} ${r1(p[k + 1])}`), (on = true);
					}
					pen.path(d, { stroke: color, width: 2 });
				}
				const r = line ? (inSight <= f.width / 14 ? 3.5 : 0) : inSight <= 60 ? 4.5 : inSight <= 500 ? 3.5 : inSight <= 3000 ? 2.4 : 1.4;
				// Between two gaps a line has no length: a dot shows it.
				const lone = (k: number) => !Number.isNaN(y[k]) && !(y[k - 1] === y[k - 1]) && !(y[k + 1] === y[k + 1]);
				const at = thinPoints(x.map((v) => v - f.left), r ? y : y.map((v, k) => (lone(k) ? v : NaN)), f.width + 1, bottom + 1, r > 3 ? 0.5 : r > 2 ? 1 : 1.5);
				let d = '';
				for (let k = 0; k < at.length; k += 2) d += mark(s.slot, at[k] + f.left, at[k + 1], r || 2.5);
				if (d) pen.path(d, { fill: color, ...(r > 3 && { stroke: look.surface, width: 1 }), alpha: r && r < 2 ? 0.75 : 1 });
			}
			if (s.error) {
				let d = '';
				const cap = Math.min(4, f.width / x.length / 3);
				for (let k = 0; k < x.length; k++) {
					const e = s.error[k];
					if (!(e > 0) || Number.isNaN(y[k])) continue;
					const low = f.logY && s.y[k] - e <= 0 ? bottom + 9 : py(s.y[k] - e);
					const at = x[k] + middle;
					d += `M${r1(at)} ${r1(low)}V${r1(py(s.y[k] + e))}M${r1(at - cap)} ${r1(low)}h${r1(cap * 2)}M${r1(at - cap)} ${r1(py(s.y[k] + e))}h${r1(cap * 2)}`;
				}
				pen.path(d, { stroke: plot.kind === 'bars' ? look.text : color, width: 1.3 });
			}
		}
	});
	pen.path(`M${f.left} ${r1(Math.min(bottom, Math.max(f.top, foot)))}H${right}`, { stroke: look.muted });
}

// ---------------------------------------------------------------- what's under the pointer
export interface Reading {
	at: string;
	/** How many rows the points are of. */
	of: string;
	px: number;
	rows: Array<{ name: string; slot: number; text: string; py: number; px: number }>;
}
/** For a line, bars and a histogram every series at the nearest x, for points the nearest one. */
export function readAt(plot: Plot, shown: Series[], f: Frame, mx: number, my: number): Reading | null {
	const [px, py] = [across(f, plot), down(f)];
	const inside = (x: number) => x >= f.x[0] && x <= f.x[1];
	const say = (s: Series, k: number) => `${show(s.y[k], 5)}${s.error?.[k] ? ` ± ${show(s.error[k], 3)}` : ''}`;
	const rowsIn = (n: number[]) => {
		const [low, high] = [Math.min(...n), Math.max(...n)];
		return !(high > 1) ? '' : `${low < high ? `${low} to ${high}` : high} rows${n.length > 1 ? ' each' : ''}`;
	};
	const saidX = (x: number) => (plot.bands ? plot.bands[x] : plot.xScale === 'date' ? day(x) : plot.kind === 'histogram' ? (plot.bin === 1 && Number.isInteger(x) ? show(x) : plot.xScale === 'log' ? `${show(x / Math.sqrt(plot.bin), 3)} to ${show(x * Math.sqrt(plot.bin), 3)}` : `${show(x - plot.bin / 2)} to ${show(x + plot.bin / 2)}`) : show(x));
	if (plot.kind === 'points') {
		let [best, found, at] = [30 ** 2, null as Series | null, 0];
		for (const s of shown) {
			for (let k = 0; k < s.x.length; k++) {
				if (!inside(s.x[k])) continue;
				const d = (px(s.x[k]) - mx) ** 2 + (py(s.y[k]) - my) ** 2;
				if (d < best) [best, found, at] = [d, s, k];
			}
		}
		if (!found) return null;
		const x = px(found.x[at]);
		return { at: saidX(found.x[at]), of: rowsIn([found.of?.[at] ?? 1]), px: x, rows: [{ name: found.name, slot: found.slot, text: say(found, at), py: py(found.y[at]), px: x }] };
	}
	const [want] = spot(f, plot, mx, my);
	let near = NaN;
	for (const s of shown) {
		const k = place(s.x, want);
		for (const x of [s.x[k - 1], s.x[k]]) if (x !== undefined && inside(x) && !(Math.abs(px(x) - mx) >= Math.abs(px(near) - mx))) near = x;
	}
	if (Number.isNaN(near)) return null;
	const rows = shown.flatMap((s, i) => {
		const k = place(s.x, near);
		if (s.x[k] !== near || Number.isNaN(s.y[k])) return [];
		const side = plot.kind === 'bars' ? bar(f, plot, i, shown.length) : null;
		return [{ name: s.name, slot: s.slot, text: say(s, k), py: py(s.y[k]), px: px(near) + (side ? side.from + side.width / 2 : 0) }];
	});
	return { at: saidX(near), of: rowsIn(shown.flatMap((s) => (s.of && s.x[place(s.x, near)] === near ? [s.of[place(s.x, near)]] : []))), px: px(near), rows };
}
