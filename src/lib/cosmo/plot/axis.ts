/** Axes: where the ticks go and what they say. */
export type Scale = 'linear' | 'log' | 'date' | 'bands';
export type Range = [from: number, to: number];
export interface Tick {
	at: number;
	text: string;
}

const UP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const power = (n: number) => `10${n < 0 ? '⁻' : ''}${[...String(Math.abs(n))].map((d) => UP[+d]).join('')}`;

function fixed(n: number, decimals: number): string {
	const [whole, part] = Math.abs(n).toFixed(decimals).split('.');
	const spaced = whole.length > 4 ? whole.replace(/\B(?=(\d{3})+$)/g, '\u2009') : whole;
	const text = part ? `${spaced}.${part}` : spaced;
	return n < 0 && /[1-9]/.test(text) ? `−${text}` : text;
}

function powers(n: number, digits: number): string {
	if (n === 0) return '0';
	const [m, e] = Math.abs(n).toExponential(digits - 1).split('e');
	return `${n < 0 ? '−' : ''}${m.includes('.') ? m.replace(/\.?0+$/, '') : m} × ${power(+e)}`;
}

/** Thin spaces from 10,000 on, a real minus, and powers of ten for what's very big or small. */
export function show(n: number, digits = 6): string {
	if (!Number.isFinite(n)) return 'none';
	if (n === 0) return '0';
	const size = Math.floor(Math.log10(Math.abs(n)));
	if (size >= 9 || size < -4) return powers(n, Math.min(digits, 5));
	const text = fixed(n, Math.max(0, Math.min(12, digits - 1 - size)));
	return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
}

function step(span: number, count: number): number {
	const raw = span / Math.max(1, count);
	const ten = 10 ** Math.floor(Math.log10(raw));
	return ten * ([1, 2, 5].find((m) => m * ten >= raw * 0.999) ?? 10);
}

/** `count`: about how many fit. */
export function ticks([from, to]: Range, count: number, scale: Scale): Tick[] {
	if (!(to > from)) return [];
	if (scale === 'date') return dates(from, to, count);
	if (scale === 'log') {
		const [a, b] = [Math.ceil(Math.log10(from) - 1e-9), Math.floor(Math.log10(to) + 1e-9)];
		if (b - a >= 1) {
			const every = Math.max(1, Math.ceil((b - a + 1) / Math.max(2, count)));
			const out: Tick[] = [];
			for (let n = Math.ceil(a / every) * every; n <= b; n += every) out.push({ at: 10 ** n, text: power(n) });
			if (out.length > 1) return out;
		}
		const out: Tick[] = [];
		for (let n = a - 1; n <= b; n++) for (const m of [1, 2, 5]) if (m * 10 ** n >= from * 0.999 && m * 10 ** n <= to * 1.001) out.push({ at: m * 10 ** n, text: show(m * 10 ** n) });
		if (out.length > 1) return out;
	}
	const by = step(to - from, count);
	const out: number[] = [];
	for (let i = Math.ceil(from / by - 1e-9); i * by <= to + by * 1e-9 && out.length < 100; i++) out.push(i * by);
	// All of them with the same number of decimals.
	const top = Math.max(...out.map(Math.abs), by);
	const digits = Math.max(1, Math.floor(Math.log10(top)) - Math.floor(Math.log10(by) + 1e-9) + 1);
	const decimals = Math.max(0, -Math.floor(Math.log10(by) + 1e-9));
	const plain = top < 1e6 && by >= 1e-4;
	return out.map((n) => ({ at: n, text: plain ? fixed(n, decimals) : powers(Math.abs(n) < by / 1e6 ? 0 : n, digits) }));
}

const [SECOND, MINUTE, HOUR, DAY] = [1000, 60_000, 3_600_000, 86_400_000];
const STEPS = [1, 2, 5, 15, 30].map((n) => n * SECOND).concat([1, 2, 5, 15, 30].map((n) => n * MINUTE), [1, 3, 6, 12].map((n) => n * HOUR), [1, 2, 7, 14].map((n) => n * DAY));
const said = (t: number, o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleString('en-US', { timeZone: 'UTC', hourCycle: 'h23', ...o });

function dates(from: number, to: number, count: number): Tick[] {
	const raw = (to - from) / Math.max(1, count);
	if (raw < SECOND / 2) return ticks([from, to], count, 'linear').map((t) => ({ at: t.at, text: `${said(t.at, { second: 'numeric' })}.${String(Math.round(t.at) % 1000).padStart(3, '0')}` }));
	const by = STEPS.find((s) => s >= raw * 0.999);
	if (by) {
		const out: Tick[] = [];
		// Weeks start on a Monday.
		const start = by >= 7 * DAY ? 4 * DAY : 0;
		for (let t = Math.ceil((from - start) / by) * by + start; t <= to; t += by) {
			const midnight = t % DAY === 0;
			out.push({ at: t, text: midnight ? said(t, { month: 'short', day: 'numeric' }) : said(t, { hour: '2-digit', minute: '2-digit', ...(by < MINUTE && { second: '2-digit' }) }) });
		}
		return out;
	}
	const months = [1, 3, 6].find((m) => m * 30.4 * DAY >= raw * 0.999) ?? 12 * Math.max(1, step((to - from) / (365.25 * DAY), count));
	const out: Tick[] = [];
	const first = new Date(from);
	for (let m = Math.floor((first.getUTCFullYear() * 12 + first.getUTCMonth()) / months) * months; ; m += months) {
		const t = Date.UTC(Math.floor(m / 12), m % 12, 1);
		if (t > to) return out;
		if (t >= from) out.push({ at: t, text: m % 12 === 0 ? String(m / 12) : said(t, { month: 'short', ...(months < 12 && !out.length && { year: 'numeric' }) }) });
	}
}

/** A date in full, with a time only if it has one. */
export const day = (t: number) => said(t, { year: 'numeric', month: 'short', day: 'numeric', ...(t % DAY !== 0 && { hour: '2-digit', minute: '2-digit', ...(t % MINUTE !== 0 && { second: '2-digit' }) }) });

/** Where a value is between the ends, 0 to 1. */
export function part(n: number, [from, to]: Range, scale: Scale): number {
	return scale === 'log' ? Math.log(n / from) / Math.log(to / from) : (n - from) / (to - from);
}
export function valueAt(p: number, [from, to]: Range, scale: Scale): number {
	return scale === 'log' ? from * (to / from) ** p : from + p * (to - from);
}

/** A bit of air around the values; bars stand on zero, and so does what's near it. */
export function around(low: number, high: number, scale: Scale, zero = false): Range {
	if (scale === 'log') {
		const air = low === high ? 2 : (high / low) ** 0.05;
		return [low / air, high * air];
	}
	const near = zero || (low >= 0 && low < high * 0.3);
	if (near) [low, high] = [Math.min(0, low), Math.max(0, high)];
	const air = (high - low) * 0.05 || Math.abs(high) * 0.1 || 1;
	return [near && low === 0 ? 0 : low - air, near && high === 0 ? 0 : high + air];
}
