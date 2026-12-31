import { numberIn, type Table } from '../table.ts';

/** What the columns of a table are, and what to plot of them when nobody has said. */
export interface Column {
	/** Unique, also when the file uses a name twice. */
	name: string;
	kind: 'number' | 'date' | 'words';
	/** For numbers and dates (in ms), NaN where there's none. For words, their index in `levels`. */
	values: Float64Array;
	/** The different values in order, when there are few enough to tell apart. */
	levels: string[] | null;
	/** Goes up or down in the file, or over and over the same even steps: something that was set, not measured. */
	steady: boolean;
}

export const AGGREGATES = { mean: 'Mean', sum: 'Sum', count: 'Number of rows', min: 'Minimum', max: 'Maximum', every: 'Every point' } as const;
export const KINDS = { auto: 'Automatic', line: 'Line', points: 'Points', bars: 'Bars', histogram: 'Histogram' } as const;

/** Columns are named and not numbered, so it can be kept and still fits when the file gets another one. */
export interface Choice {
	/** '' is the row's number. */
	x: string;
	/** None: the number of rows. */
	y: string[];
	color: string;
	kind: keyof typeof KINDS;
	rows: keyof typeof AGGREGATES;
	logX: boolean;
	logY: boolean;
}

/** More than this isn't a category. */
export const MANY = 60;

const DAY = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.(\d+))?)?(Z|[+-]\d\d:?\d\d)?)?$/;
/** Without a zone it's read as UTC and shown as UTC, so it shows what the file says. */
export function dateIn(cell: string): number | null {
	const s = cell.trim();
	const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
	const iso = us ? `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}` : s;
	const m = DAY.exec(iso);
	if (!m) return null;
	const t = Date.parse(m[4] ? `${iso.replace(' ', 'T')}${m[8] ? '' : 'Z'}` : iso);
	return Number.isNaN(t) ? null : t;
}

const GAP = /^(|nan|na|n\/a|null|none|-+|\?|[-+]?inf(inity)?)$/i;
const inOrder = new Intl.Collator('en', { numeric: true });

export function columnsOf(table: Table): Column[] {
	const seen = new Set<string>();
	return Array.from({ length: table.columns }, (_, i) => {
		const plain = table.head?.[i]?.trim() || `Column ${i + 1}`;
		let name = plain;
		for (let n = 2; seen.has(name); n++) name = `${plain} (${n})`;
		seen.add(name);
		return column(name, table.rows, i);
	});
}

function column(name: string, rows: string[][], i: number): Column {
	const read = (parse: (cell: string) => number | null) => {
		const values = new Float64Array(rows.length).fill(NaN);
		let [good, bad] = [0, 0];
		for (let r = 0; r < rows.length; r++) {
			const n = parse(rows[r][i] ?? '');
			if (n !== null) (values[r] = n), good++;
			// A stray word is a gap, but a column of words with a few numbers stays words.
			else if (!GAP.test((rows[r][i] ?? '').trim()) && ++bad > rows.length / 10) return null;
		}
		return good > bad * 9 ? values : null;
	};
	const numbers = read(numberIn);
	const values = numbers ?? read(dateIn);
	if (values) {
		const few = new Set<number>();
		for (const v of values) if (!Number.isNaN(v) && few.add(v).size > MANY) break;
		const whole = few.size <= MANY && [...few].every(Number.isInteger);
		return { name, kind: numbers ? 'number' : 'date', values, levels: numbers && whole ? [...few].sort((a, b) => a - b).map(String) : null, steady: isSteady(values) };
	}
	const all = new Map<string, number>();
	const text = rows.map((r) => (r[i] ?? '').trim());
	for (const t of text) if (t && !all.has(t)) all.set(t, 0);
	const levels = [...all.keys()].sort(inOrder.compare);
	levels.forEach((l, n) => all.set(l, n));
	return { name, kind: 'words', values: Float64Array.from(text, (t) => all.get(t) ?? NaN), levels, steady: false };
}

function isSteady(values: Float64Array): boolean {
	const v = values.filter((x) => !Number.isNaN(x));
	if (v.length < 3) return false;
	let [up, down] = [true, true];
	for (let i = 1; i < v.length; i++) {
		if (v[i] < v[i - 1]) up = false;
		if (v[i] > v[i - 1]) down = false;
	}
	const steps = Float64Array.from(new Set(v)).sort();
	if (steps.length < 3) return false;
	if (up || down) return true;
	if (steps.length > v.length / 2) return false;
	const even = (f: (a: number, b: number) => number) => {
		const gaps = Array.from(steps.subarray(1), (b, i) => f(steps[i], b)).sort((a, b) => a - b);
		return gaps[0] > 0 && gaps[gaps.length - 1] < gaps[gaps.length >> 1] * 1.6;
	};
	return even((a, b) => b - a) || (steps[0] > 0 && even((a, b) => Math.log(b / a)));
}

const words = (name: string) => name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z±]+/).filter(Boolean);
const has = (name: string, list: string) => words(name).some((w) => list.split(' ').includes(w));
const ERROR = 'std stdev stddev sd se sem stderr err error errors unc uncertainty sigma ± ci';
const RESULT = 'count counts mean avg average median p prob probability error err loss accuracy acc score fidelity rate yield value y result energy power signal intensity time duration';
const RUNNING = 'time t x index step steps epoch iteration iter date day datetime timestamp year';

/** The column with the errors of `y`: named after it (`mean_std`), or right beside it and named nothing else (`mean`, `std`). */
export function errorOf(columns: Column[], y: string): Column | null {
	const at = columns.findIndex((c) => c.name === y);
	const base = words(y).join(' ');
	const found = columns.find((c, i) => {
		if (i === at || c.kind !== 'number' || !has(c.name, ERROR)) return false;
		const rest = words(c.name).filter((w) => !ERROR.split(' ').includes(w)).join(' ');
		return rest ? rest === base : i === at + 1;
	});
	return found && !found.values.some((v) => v < 0) ? found : null;
}

/** Can stand for a color: few different values, that come back. */
export const canColor = (c: Column) => !!c.levels && c.levels.length > 1 && c.levels.length <= MANY;

export function guess(columns: Column[]): Choice {
	const choice: Choice = { x: '', y: [], color: '', kind: 'auto', rows: 'mean', logX: false, logY: false };
	const rows = columns[0]?.values.length ?? 0;
	const few = (c: Column) => canColor(c) && c.levels!.length <= 10 && c.levels!.length <= rows / 2;
	const measured = columns.filter((c) => c.kind === 'number');
	const errors = new Set(measured.map((c) => errorOf(columns, c.name)));
	const results = measured.filter((c) => !errors.has(c) && has(c.name, RESULT));

	const steady = columns.filter((c) => c.steady && (!results.includes(c) || has(c.name, RUNNING)));
	// Words go along x when each is a row of its own, or when there aren't two measures to set against each other.
	const names = columns.filter((c) => c.kind === 'words' && c.levels!.length > 1 && c.levels!.length <= MANY);
	const two = measured.filter((c) => !errors.has(c) && !few(c)).length > 1;
	const x =
		steady.find((c) => c.kind === 'date' || has(c.name, RUNNING)) ??
		names.find((c) => c.levels!.length === rows) ??
		// A mode's number is steady too, but rather a category.
		steady.find((c) => !few(c)) ??
		steady[0] ??
		names.find((c) => !two || c.levels!.length > rows / 2);
	const rest = measured.filter((c) => c !== x && !errors.has(c));
	const y = results.find((c) => c !== x) ?? rest.filter((c) => !few(c)).at(-1) ?? rest.at(-1);
	const free = x ?? rest.find((c) => c !== y && !few(c));
	choice.x = free?.name ?? '';
	choice.y = y ? [y.name] : measured.length === 1 ? [measured[0].name] : [];
	if (choice.y[0] === choice.x) choice.x = '';
	const colors = columns.filter((c) => few(c) && c.name !== choice.x && !choice.y.includes(c.name) && !errors.has(c));
	choice.color = (colors.find((c) => c.kind === 'words') ?? colors[0])?.name ?? '';
	if (y && !free) choice.kind = 'histogram';
	// Measured against measured: a point is a row.
	if (free && !free.steady && free.kind === 'number') choice.rows = 'every';
	return choice;
}

/** A kept choice, if the columns it names are still there and still what they were. */
export function fits(columns: Column[], c: Choice | undefined): Choice | null {
	const named = (name: string) => columns.find((k) => k.name === name);
	if (!c || !Array.isArray(c.y) || !(c.kind in KINDS) || !(c.rows in AGGREGATES)) return null;
	if (c.x && !named(c.x)) return null;
	if (!c.y.every((y) => named(y)?.kind === 'number')) return null;
	if (c.color && !(named(c.color) && canColor(named(c.color)!))) return null;
	return c;
}
