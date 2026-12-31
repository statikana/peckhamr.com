import type { Range, Scale } from './axis.ts';
import { AGGREGATES, errorOf, type Choice, type Column } from './columns.ts';

/** From a table's columns and what was chosen to what's drawn. Runs once per choice, not per frame. */
export interface Series {
	name: string;
	/** Its color and shape. It keeps them when others are hidden. */
	slot: number;
	/** In order. In a histogram, the middles of its bins. */
	x: Float64Array;
	y: Float64Array;
	error: Float64Array | null;
	/** How many rows each point is made of, when some are of more than one. */
	of: Float64Array | null;
}
export interface Plot {
	kind: 'line' | 'points' | 'bars' | 'histogram';
	series: Series[];
	/** The names of the bars, when x is words or bars. */
	bands: string[] | null;
	xScale: Scale;
	xName: string;
	yName: string;
	/** In a histogram, how wide a bin is, or by how much each is wider on a log axis. */
	bin: number;
	/** What isn't shown, and why. */
	notes: string[];
	/** Why there's nothing to show. */
	wrong: string;
}

const BARS = 400;
const many = (n: number, one: string, more: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;

export function plotOf(columns: Column[], c: Choice, words: (n: number, date: boolean) => string): Plot {
	const named = (name: string) => columns.find((k) => k.name === name) ?? null;
	const color = named(c.color);
	const ys = c.rows === 'count' || !c.y.length ? [null] : c.y.map((y) => named(y)!);
	const rows = columns[0]?.values.length ?? 0;
	const levels = color?.levels ?? null;
	/** Which series a row is in, -1 for none. */
	const groupOf = !color || !levels ? null : color.kind === 'words' ? color.values : numbersToLevels(color.values, levels);
	const nameOf = (y: Column | null, g: number) => [ys.length > 1 || !levels ? (y?.name ?? 'Rows') : '', levels ? (color!.kind === 'words' ? levels[g] : `${color!.name} ${levels[g]}`) : ''].filter(Boolean).join(' · ');
	const plot: Plot = { kind: 'line', series: [], bands: null, xScale: 'linear', xName: c.x || 'Row', yName: '', bin: 0, notes: [], wrong: '' };
	const groups = levels?.length ?? 1;
	const dropped = { x: 0, y: 0, gaps: 0 };

	if (c.kind === 'histogram') {
		const of = c.y.map((y) => named(y)!);
		if (!of.length) return { ...plot, kind: 'histogram', wrong: 'A histogram is of a column of numbers. Choose one under y.' };
		return histogram(plot, of, groups, groupOf, nameOf, c.logX);
	}

	const x = named(c.x);
	plot.kind = c.kind !== 'auto' ? c.kind : x?.kind === 'words' ? 'bars' : !x || x.steady ? 'line' : 'points';
	let xs = x ? x.values : Float64Array.from({ length: rows }, (_, i) => i + 1);
	const asBands = plot.kind === 'bars' || x?.kind === 'words';
	plot.xScale = asBands ? 'bands' : x?.kind === 'date' ? 'date' : c.logX ? 'log' : 'linear';
	if (asBands) {
		if (x?.kind === 'words') plot.bands = x.levels!;
		else {
			const steps = Float64Array.from(new Set(xs.filter((v) => !Number.isNaN(v)))).sort();
			const at = new Map(Array.from(steps, (v, i) => [v, i] as const));
			xs = xs.map((v) => at.get(v) ?? NaN);
			plot.bands = Array.from(steps, (v) => words(v, x?.kind === 'date'));
		}
		if (plot.bands.length > BARS) return { ...plot, wrong: `“${plot.xName}” has ${plot.bands.length.toLocaleString('en-US')} different values, too many for ${plot.kind === 'bars' ? 'bars' : 'names on an axis'}. ${x?.kind === 'words' ? 'Choose another x.' : 'Choose a line or a histogram.'}` };
	}

	let merged = false;
	for (const [i, y] of ys.entries()) {
		const errors = y && c.rows !== 'count' ? errorOf(columns, y.name) : null;
		// Row numbers of each series, in order of x.
		const lists: number[][] = Array.from({ length: groups }, () => []);
		for (let r = 0; r < rows; r++) {
			const g = groupOf ? groupOf[r] : 0;
			if (Number.isNaN(g)) continue;
			if (Number.isNaN(xs[r])) dropped.gaps++;
			else if (plot.xScale === 'log' && xs[r] <= 0) dropped.x++;
			else lists[g].push(r);
		}
		for (const [g, list] of lists.entries()) {
			if (!list.length) continue;
			list.sort((a, b) => xs[a] - xs[b] || a - b);
			const s = c.rows === 'every' && y ? every(list, xs, y.values, errors) : gathered(list, xs, y?.values ?? null, y ? c.rows : 'count', errors);
			if (y && s.of) merged = true;
			if (c.logY) for (let k = 0; k < s.y.length; k++) if (s.y[k] <= 0) (s.y[k] = NaN), dropped.y++;
			plot.series.push({ name: nameOf(y, g), slot: i * groups + g, ...s });
		}
	}
	const names = ys.map((y) => y?.name ?? '');
	plot.yName = !ys[0] ? AGGREGATES.count : names.length > 3 ? '' : `${merged && c.rows !== 'every' ? `${AGGREGATES[c.rows]} of ` : ''}${names.join(', ')}`;
	if (dropped.gaps) plot.notes.push(`${many(dropped.gaps, 'row has', 'rows have')} no ${plot.xName}.`);
	if (dropped.x) plot.notes.push(`${many(dropped.x, 'row isn’t', 'rows aren’t')} shown: a log axis has no place for an x of zero or less.`);
	if (dropped.y) plot.notes.push(`${many(dropped.y, 'point isn’t', 'points aren’t')} shown: a log axis has no place for zero or less.`);
	if (!plot.series.some((s) => s.y.some((v) => !Number.isNaN(v)))) plot.wrong = dropped.x || dropped.y ? 'Nothing here is above zero, so a log axis can’t show it.' : `There are no numbers to plot in “${names.join(', ') || plot.xName}”.`;
	return plot;
}

function numbersToLevels(values: Float64Array, levels: string[]): Float64Array {
	const at = new Map(levels.map((l, i) => [Number(l), i]));
	return values.map((v) => at.get(v) ?? NaN);
}

type Points = Pick<Series, 'x' | 'y' | 'error' | 'of'>;
function every(list: number[], xs: Float64Array, ys: Float64Array, errors: Column | null): Points {
	const pick = (v: Float64Array) => Float64Array.from(list, (r) => v[r]);
	return { x: pick(xs), y: pick(ys), error: errors && pick(errors.values), of: null };
}

/** Rows with the same x become one point. Without a number they count for nothing, and alone they're a gap. */
function gathered(list: number[], xs: Float64Array, ys: Float64Array | null, how: Choice['rows'], errors: Column | null): Points {
	const [x, y, of, error]: number[][] = [[], [], [], []];
	let more = false;
	for (let i = 0; i < list.length; ) {
		const at = xs[list[i]];
		let [n, sum, low, high] = [0, 0, Infinity, -Infinity];
		const first = list[i];
		for (; i < list.length && xs[list[i]] === at; i++) {
			const v = ys ? ys[list[i]] : 1;
			if (Number.isNaN(v)) continue;
			n++;
			sum += v;
			if (v < low) low = v;
			if (v > high) high = v;
		}
		x.push(at);
		of.push(n);
		error.push(errors ? errors.values[first] : NaN);
		y.push(how === 'count' ? n : !n ? NaN : how === 'sum' ? sum : how === 'min' ? low : how === 'max' ? high : sum / n);
		if (n > 1) more = true;
	}
	// An error is one row's: what it is for a mean of several, the file doesn't say.
	return { x: Float64Array.from(x), y: Float64Array.from(y), error: errors && !more ? Float64Array.from(error) : null, of: more && how !== 'count' ? Float64Array.from(of) : null };
}

/** Edges of round width, about as many as the data can carry (Freedman and Diaconis). */
export function binsFor(sorted: Float64Array, whole: boolean): { start: number; width: number; count: number } {
	const [low, high] = [sorted[0], sorted[sorted.length - 1]];
	if (low === high) return { start: low - 0.5, width: 1, count: 1 };
	const at = (p: number) => sorted[Math.floor(p * (sorted.length - 1))];
	const raw = Math.min((high - low) / 5, Math.max((high - low) / 60, (2 * (at(0.75) - at(0.25))) / Math.cbrt(sorted.length)));
	const ten = 10 ** Math.floor(Math.log10(raw));
	let width = ten * [1, 2, 5, 10].find((m) => m * ten >= raw * 0.999)!;
	if (whole) width = high - low <= 40 ? 1 : Math.max(1, Math.round(width));
	// A whole number stands in the middle of its bin.
	const shift = whole && width === 1 ? 0.5 : 0;
	const start = Math.floor((low + shift) / width + 1e-9) * width - shift;
	return { start, width, count: Math.floor((high - start) / width + 1e-9) + 1 };
}

function histogram(plot: Plot, of: Column[], groups: number, groupOf: Float64Array | null, nameOf: (y: Column, g: number) => string, log: boolean): Plot {
	const lists: Array<{ name: string; slot: number; values: Float64Array }> = [];
	let under = 0;
	for (const [i, c] of of.entries()) {
		for (let g = 0; g < groups; g++) {
			let values = c.values.filter((v, r) => !Number.isNaN(v) && (!groupOf || groupOf[r] === g));
			if (log) {
				const all = values.length;
				values = values.filter((v) => v > 0).map(Math.log10);
				under += all - values.length;
			}
			if (values.length) lists.push({ name: nameOf(c, g), slot: i * groups + g, values });
		}
	}
	const all = new Float64Array(lists.reduce((n, l) => n + l.values.length, 0));
	let end = 0;
	for (const l of lists) all.set(l.values, end), (end += l.values.length);
	all.sort();
	const out: Plot = { ...plot, kind: 'histogram', xScale: log ? 'log' : 'linear', xName: of.map((c) => c.name).join(', '), yName: AGGREGATES.count };
	if (under) out.notes.push(`${many(under, 'row isn’t', 'rows aren’t')} shown: a log axis has no place for zero or less.`);
	if (!all.length) return { ...out, wrong: under ? 'Nothing here is above zero, so a log axis can’t show it.' : `There are no numbers in “${out.xName}”.` };
	const { start, width, count } = binsFor(all, !log && all.every(Number.isInteger));
	out.bin = log ? 10 ** width : width;
	const x = Float64Array.from({ length: count }, (_, i) => (log ? 10 ** (start + (i + 0.5) * width) : start + (i + 0.5) * width));
	out.series = lists.map(({ name, slot, values }) => {
		const y = new Float64Array(count);
		for (const v of values) y[Math.min(count - 1, Math.max(0, Math.floor((v - start) / width + 1e-9)))]++;
		return { name, slot, x, y, error: null, of: null };
	});
	return out;
}

/** The lowest and highest of what's in sight. With `within`, y only for those x. */
export function reach(plot: Plot, series: Series[], within?: Range): { x: Range; y: Range } | null {
	const [x, y]: Range[] = [[Infinity, -Infinity], [Infinity, -Infinity]];
	for (const s of series) {
		for (let i = 0; i < s.x.length; i++) {
			if (Number.isNaN(s.y[i]) || (within && (s.x[i] < within[0] || s.x[i] > within[1]))) continue;
			const e = s.error?.[i] || 0;
			if (s.x[i] < x[0]) x[0] = s.x[i];
			if (s.x[i] > x[1]) x[1] = s.x[i];
			if (s.y[i] - e < y[0]) y[0] = s.y[i] - e;
			if (s.y[i] + e > y[1]) y[1] = s.y[i] + e;
		}
	}
	return x[0] <= x[1] ? { x, y } : null;
}

/** Where `at` would be in a sorted list. */
export function place(x: Float64Array, at: number): number {
	let [low, high] = [0, x.length];
	while (low < high) {
		const mid = (low + high) >> 1;
		if (x[mid] < at) low = mid + 1;
		else high = mid;
	}
	return low;
}

/** The pixels of a line, with at most four per column: where it enters, its lowest, its highest and where it leaves. NaN is a gap. */
export function thinLine(x: ArrayLike<number>, y: ArrayLike<number>): number[] {
	const out: number[] = [];
	const n = x.length;
	for (let i = 0; i < n; ) {
		if (Number.isNaN(y[i])) {
			out.push(NaN, NaN);
			i++;
			continue;
		}
		const column = Math.floor(x[i]);
		let [low, high, last] = [i, i, i];
		const first = i;
		for (; i < n && !Number.isNaN(y[i]) && Math.floor(x[i]) === column; i++) {
			if (y[i] < y[low]) low = i;
			if (y[i] > y[high]) high = i;
			last = i;
		}
		for (const k of [...new Set([first, Math.min(low, high), Math.max(low, high), last])].sort((a, b) => a - b)) out.push(x[k], y[k]);
	}
	return out;
}

/** Without the points that would land on another one's pixel. */
export function thinPoints(x: ArrayLike<number>, y: ArrayLike<number>, width: number, height: number, size = 1): number[] {
	const across = Math.ceil(width / size) + 1;
	const taken = new Uint8Array(across * (Math.ceil(height / size) + 1));
	const out: number[] = [];
	for (let i = 0; i < x.length; i++) {
		if (!(x[i] >= 0 && x[i] <= width && y[i] >= 0 && y[i] <= height)) continue;
		const cell = Math.floor(y[i] / size) * across + Math.floor(x[i] / size);
		if (taken[cell]) continue;
		taken[cell] = 1;
		out.push(x[i], y[i]);
	}
	return out;
}
