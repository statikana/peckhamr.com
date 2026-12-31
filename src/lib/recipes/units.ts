/**
 * Units: what they're called, what they come to, and how an amount is said in something there's a spoon, a cup or a mark for.
 *
 * What the rounding may cost, held to in units.test.ts:
 * - cups and spoons: 6%, so that 250 ml is a cup, or a quarter of a teaspoon where that's more, and an eighth below a tablespoon
 * - grams and milliliters: 2.5%, or half a gram or 2.5 ml where that's more
 * - ounces and pounds: 3.5%, or an eighth of an ounce where that's more
 * - butter by the stick: 5%, or half a tablespoon where that's more
 */
import { decimal, fraction, nearest } from './numbers.ts';

export type Volume = 'tsp' | 'tbsp' | 'cup' | 'floz' | 'pint' | 'quart' | 'gallon' | 'ml' | 'cl' | 'dl' | 'l';
export type Mass = 'g' | 'kg' | 'mg' | 'oz' | 'lb';
export type Unit = Volume | Mass | 'stick';

/** Milliliters in one, by US measure. */
export const ML: Record<Volume, number> = { tsp: 4.92892, tbsp: 14.7868, cup: 236.588, floz: 29.5735, pint: 473.176, quart: 946.353, gallon: 3785.41, ml: 1, cl: 10, dl: 100, l: 1000 };
/** Grams in one. */
export const G: Record<Mass, number> = { g: 1, kg: 1000, mg: 0.001, oz: 28.3495, lb: 453.592 };
/** A stick of butter: half a cup, a quarter of a pound. */
export const STICK_G = 113.4;

export const isVolume = (u: Unit): u is Volume => u in ML;
export const isMass = (u: Unit): u is Mass => u in G;
export const isMetric = (u: Unit) => ['g', 'kg', 'mg', 'ml', 'cl', 'dl', 'l'].includes(u);

// T is a tablespoon and t a teaspoon, so those and a few more are told apart by case. The longer names come first.
const NAMES: [RegExp, Unit][] = [
	[/(?:table\s?spoon(?:ful)?s?|tbsps?|tblsps?|tbls?|tbs)(?!\p{L})\.?/iuy, 'tbsp'],
	[/(?:tea\s?spoon(?:ful)?s?|tsps?)(?!\p{L})\.?/iuy, 'tsp'],
	[/T[Bb]?(?!\p{L}|-(?!\d))\.?/uy, 'tbsp'],
	[/t(?!\p{L}|-(?!\d))\.?/uy, 'tsp'],
	[/cup(?:ful)?s?(?!\p{L})/iuy, 'cup'],
	[/[cC](?!\p{L}|-(?!\d))\.?/uy, 'cup'],
	[/(?:fluid\s+(?:ounces?|oz)|fl\.?\s*(?:ounces?|ozs?))(?!\p{L})\.?/iuy, 'floz'],
	[/(?:pints?|pts?)(?!\p{L})\.?/iuy, 'pint'],
	[/(?:quarts?|qts?)(?!\p{L})\.?/iuy, 'quart'],
	[/(?:gallons?|gals?)(?!\p{L})\.?/iuy, 'gallon'],
	[/(?:milli(?:liter|litre)s?|mls?|cc)(?!\p{L})\.?/iuy, 'ml'],
	[/(?:centi(?:liter|litre)s?|cl)(?!\p{L})\.?/iuy, 'cl'],
	[/(?:deci(?:liter|litre)s?|dl)(?!\p{L})\.?/iuy, 'dl'],
	[/(?:liters?|litres?|ltrs?|l)(?!\p{L})\.?/iuy, 'l'],
	[/(?:kilo(?:gram|gramme)?s?|kgs?)(?!\p{L})\.?/iuy, 'kg'],
	[/(?:milligrams?|mg)(?!\p{L})\.?/iuy, 'mg'],
	[/(?:gram(?:me)?s?|gms?|gr?)(?!\p{L}|-(?!\d))\.?/iuy, 'g'],
	[/(?:ounces?|ozs?)(?!\p{L})\.?/iuy, 'oz'],
	[/(?:pounds?|lbs?)(?!\p{L})\.?/iuy, 'lb'],
	[/sticks?(?!\p{L})/iuy, 'stick']
];

/** The unit that starts right here, and where it ends. */
export function unitAt(text: string, at: number): { unit: Unit; end: number } | null {
	for (const [name, unit] of NAMES) {
		name.lastIndex = at;
		const m = name.exec(text);
		if (m) return { unit, end: at + m[0].length };
	}
	return null;
}

/** One piece of an amount as it's shown: "1½ cups" is one, "3 tbsp + 1 tsp" is two. */
export interface Term {
	n: string;
	unit: string;
}

const PLURAL: Record<string, string> = { cup: 'cups', stick: 'sticks', pint: 'pints', quart: 'quarts', gallon: 'gallons' };
export const term = (n: number, unit: string): Term => ({ n: fraction(n), unit: n > 1 ? (PLURAL[unit] ?? unit) : unit });
/** "3 tbsp + 1 tsp", but "1 lb 2 oz". */
export const say = (terms: Term[]) => terms.map((t) => `${t.n} ${t.unit}`.trim()).join(terms[0].unit === 'lb' ? ' ' : ' + ');

/** Quarters and thirds of a cup, as they're on the shelf. */
const CUPS = [0, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4];
const TSP = { cup: 48, tbsp: 3, tsp: 1 };
type Measure = [number, keyof typeof TSP];

/**
 * An amount in cups and spoons, given in teaspoons. Of everything that's close enough, the one with the fewest measures to
 * get out, and of those the closest.
 */
export function cupsAndSpoons(tsp: number): Term[] {
	if (tsp < 1 / 16) return [{ n: '', unit: 'a pinch' }];
	if (tsp < 0.95) {
		const eighths = Math.max(1, Math.round(tsp * 8));
		// Seven eighths would take three spoons.
		return [term((eighths === 7 ? (tsp < 7 / 8 ? 6 : 8) : eighths) / 8, 'tsp')];
	}
	if (tsp < 2.9) return [term(nearest(tsp, tsp < 1.2 ? 1 / 8 : 1 / 4), 'tsp')];

	let best: Measure[] = [];
	let least = Infinity;
	const offer = (...measures: Measure[]) => {
		const some = measures.filter(([n]) => n > 0);
		const off = Math.abs(some.reduce((sum, [n, unit]) => sum + n * TSP[unit], 0) - tsp);
		if (!some.length || off > Math.max(0.06 * tsp, 0.25)) return;
		// A second measure counts for as much as being 5% off. Half spoons and many spoons are a nuisance too.
		const cost = some.reduce((sum, [n, unit]) => sum + 1 + (unit === 'cup' ? 0 : n % 1 ? 0.75 : unit === 'tbsp' ? n / 20 : 0.12), (off / tsp) * 20);
		if (cost < least - 1e-9) [best, least] = [some, cost];
	};
	const spoons = (cups: number, left: number) => {
		offer([cups, 'cup']);
		for (const n of [1, 1.5, 2, 2.5, 3, 3.5]) offer([cups, 'cup'], [n, 'tbsp']);
		if (left < 3) for (const n of [1, 2]) offer([cups, 'cup'], [n, 'tsp']);
	};
	if (tsp < 12) {
		spoons(0, tsp);
		for (const n of [1, 2, 3]) for (const more of [0.5, 1, 2, 2.5]) offer([n, 'tbsp'], [more, 'tsp']);
	}
	const whole = Math.floor(tsp / 48);
	for (const base of [whole - 1, whole, whole + 1]) for (const part of CUPS) if (base + part > 0) spoons(base + part, tsp - (base + part) * 48);
	return best.map(([n, unit]) => term(n, unit));
}

/** The roundest of these steps that's close enough, or else the smallest step. */
function roundest(n: number, steps: number[], within: number): number {
	const step = steps.find((s) => Math.abs(nearest(n, s) / n - 1) <= within) ?? steps[steps.length - 1];
	return nearest(n, step);
}

export function grams(g: number): Term[] {
	if (g >= 1000) return [{ n: decimal(roundest(g, [500, 250, 100, 50], 0.02) / 1000), unit: 'kg' }];
	const n = g < 10 ? Math.max(0.5, nearest(g, 0.5)) : g < 100 ? roundest(g, [50, 25, 10, 5, 1], 0.01) : roundest(g, [100, 50, 25, 10, 5], 0.01);
	return n >= 1000 ? [{ n: '1', unit: 'kg' }] : [{ n: decimal(n), unit: 'g' }];
}

export function milliliters(ml: number): Term[] {
	if (ml >= 1000 * 0.985) return [{ n: decimal(roundest(ml, [500, 250, 100, 50], 0.015) / 1000), unit: 'L' }];
	const n = ml < 10 ? Math.max(0.5, nearest(ml, 0.5)) : ml < 25 ? nearest(ml, 1) : roundest(ml, [100, 50, 25, 10, 5], 0.0155);
	return [{ n: decimal(n), unit: 'ml' }];
}

export function ounces(g: number): Term[] {
	const oz = g / G.oz;
	if (oz >= 15.8) {
		const lb = roundest(oz / 16, [1, 1 / 2, 1 / 4], 0.02);
		if (Math.abs((lb * 16) / oz - 1) <= 0.02) return [term(lb, 'lb')];
		const left = Math.round(oz) % 16;
		// Above five pounds an ounce doesn't matter.
		return oz >= 80 ? [term(nearest(oz / 16, 1 / 4), 'lb')] : [term(Math.floor(Math.round(oz) / 16), 'lb'), ...(left ? [term(left, 'oz')] : [])];
	}
	return [term(Math.max(1 / 8, oz < 0.6 ? nearest(oz, 1 / 8) : roundest(oz, [1, 1 / 2, 1 / 4], 0.025)), 'oz')];
}

/** Butter, by the marks on its wrapper: a stick is eight tablespoons. */
export function sticks(g: number): Term[] {
	const tbsp = (g / STICK_G) * 8;
	if (tbsp < 0.9) return cupsAndSpoons(tbsp * 3);
	const half = nearest(tbsp / 8, 1 / 2);
	if (half && Math.abs((half * 8) / tbsp - 1) <= 0.03) return [term(half, 'stick')];
	const whole = Math.floor(tbsp / 8);
	const left = tbsp - whole * 8;
	const near = nearest(left, whole || left > 5 ? 1 : 1 / 2);
	if (near === 8) return [term(whole + 1, 'stick')];
	return [...(whole ? [term(whole, 'stick')] : []), ...(near ? [term(near, 'tbsp')] : [])];
}
