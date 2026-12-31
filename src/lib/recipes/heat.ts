/**
 * Temperatures and lengths in a recipe's text, in the other system: "350°F" becomes "175°C (350°F)", as an oven has it.
 *
 * What the author wrote stays behind it for ovens and pans, because the oven and the pan on hand are what they are.
 * Where the recipe gives both already, nothing changes.
 */
import { decimal, fraction, nearest, numberAt } from './numbers.ts';

/** Cooks round these a little, so the usual ones aren't worked out. */
const OVEN_C: Record<number, number> = { 200: 95, 225: 110, 250: 120, 275: 135, 300: 150, 325: 165, 350: 175, 375: 190, 400: 200, 425: 220, 450: 230, 475: 245, 500: 260 };

export function toCelsius(f: number): number {
	const c = ((f - 32) * 5) / 9;
	return OVEN_C[f] ?? (f >= 300 ? nearest(c, 5) : Math.round(c));
}

/** Ovens go by 25°F, and 5 is as fine as their knobs get. Below that it's meat, milk or sugar, and a degree matters. */
export function toFahrenheit(c: number): number {
	const f = (c * 9) / 5 + 32;
	if (c < 130) return Math.round(f);
	return Math.abs(nearest(f, 25) - f) <= 8 ? nearest(f, 25) : nearest(f, 5);
}

const DEGREE = String.raw`(?:\s?°\s?|\s+degrees?\s+|\s?deg\.?\s+)`;
const LETTER = String.raw`(?:Celsius|Fahrenheit|centigrade|[CF])(?!\p{L})`;
// All that's said of it at once: "350°F", "350 degrees F", "425-450°F", "350F (175C)", "180C/160C fan/gas 4".
const ONE = String.raw`\d{2,3}(?:${DEGREE})?(?:\s?${LETTER})?(?:\s?(?:[-–—]|to|and)\s?\d{2,3})?(?:${DEGREE}|\s?)${LETTER}`;
const HEAT = new RegExp(String.raw`(?<![\d.,/])${ONE}(?:\s*(?:[/|(,=]|\bor\b)\s*(?:fan\s*)?${ONE}(?:\s*fan)?\)?)*(?:\s*[/,]\s*gas(?:\s*mark)?\s*\d+)?`, 'giu');
/** "350 degrees", without saying of what: Fahrenheit when an oven doesn't get there in Celsius. */
const BARE = /(?<![\d.,/])(\d{3})(?:\s?[-–]\s?(\d{3}))?(?:\s?°|\s+degrees)(?!\s*[CF]\b|\p{L}|\s*(?:Celsius|Fahrenheit|angle|turn))/giu;

/** Inside brackets already, a slash is easier to read than more brackets. */
const inBrackets = (text: string, at: number) => /\([^)]*$/.test(text.slice(0, at));
const both = (now: string, was: string, bracketed: boolean) => (bracketed ? `${now} / ${was}` : `${now} (${was.replace(/\s*\(\s*/g, ', ').replaceAll(')', '')})`);

export function heatIn(source: string, to: 'C' | 'F'): string {
	const text = source.replace(/(\d\s?)[º˚]/g, '$1°');
	const convert = (numbers: string[]) => `${numbers.map((n) => (to === 'C' ? toCelsius(+n) : toFahrenheit(+n))).join('–')}°${to}`;
	const out = text.replace(HEAT, (whole: string, at: number) => {
		const letters = whole.match(new RegExp(String.raw`(?<!\p{L})${LETTER}`, 'giu')) ?? [];
		if (letters.some((l) => /^f/i.test(l) === (to === 'F'))) return whole;
		// A bracket that was open before it isn't part of it.
		const extra = whole.endsWith(')') && !whole.includes('(') ? ')' : '';
		const said = extra ? whole.slice(0, -1) : whole;
		return both(convert(said.split(/[/|(,=]|\bor\b/)[0].match(/\d{2,3}/g)!), said, inBrackets(text, at)) + extra;
	});
	if (to === 'F' || out !== text) return out;
	return out.replace(BARE, (whole: string, a: string, b: string | undefined, at: number) => (+a >= 275 && +a <= 550 ? both(convert(b ? [a, b] : [a]), whole, inBrackets(text, at)) : whole));
}

/** What has a size of its own, that can't be cut to another. */
const PAN =
	/^[\s-]*(?:(?:round|square|rectangular|deep|dish|wide|diameter|non-?stick|metal|glass|ceramic|cast[- ]iron|heavy|large|loaf|cake|pie|tart|baking|springform|tube|bundt|muffin|roasting|casserole|frying|sauté|saute|rimmed)[\s,-]+)*(?:pans?|dish(?:es)?|skillets?|tins?|mou?lds?|plates?|sheets?|trays?|casseroles?|pots?|rings?|ramekins?|rounds?|squares?|crusts?|tortillas?|springform)\b/i;
const NUMBER = String.raw`(?:(?:\d+(?:\.\d+)?[\s-])?\d\s?[/⁄]\s?\d(?!\d)|\d+(?:\.\d+)?\s?[½¼¾⅓⅔⅛⅜⅝⅞]?|[½¼¾⅓⅔⅛⅜⅝⅞])`;
const BY = String.raw`\s?(?:["”″]|-?inch(?:es)?)?(?:\s?-?\s?(?:x|×|by|to)\s?-?\s?|\s?[-–]\s?)`;
const INCHES = new RegExp(String.raw`(?<![\d./\p{L}])(${NUMBER})((?:${BY}${NUMBER}){0,2})(?:[\s-]*(?:inch(?:es)?|in\.)(?!\p{L})|\s?["”″]|-in(?!\p{L}))`, 'giu');
/** "a 9 x 13 pan" is in inches, as everyone knows. */
const PAN_INCHES = /(?<![\d./\p{L}])(\d{1,2})(\s?[x×]\s?\d{1,2})(?=\s+(?:(?:baking|casserole|glass|metal)\s+)?(?:pan|dish)\b)/giu;
const CENTIMETERS = /(?<![\d.,/\p{L}])(\d+(?:[.,]\d+)?)((?:\s?(?:cm)?\s?(?:x|×|by|to|-|–)\s?\d+(?:[.,]\d+)?){0,2})[\s-]*(cm|mm|centimet(?:er|re)s?|millimet(?:er|re)s?)(?!\p{L})/giu;

/** In centimeters, as a ruler has it: 23 cm for 9 inches, 6 mm for a quarter. */
function metric(inch: number): string {
	const cm = inch * 2.54;
	if (cm < 1.6) return `${Math.floor(cm * 10)} mm`;
	const n = cm < 10 ? nearest(cm, 0.5) : Math.abs(nearest(cm, 5) / cm - 1) < 0.02 ? nearest(cm, 5) : Math.round(cm);
	return `${decimal(n)} cm`;
}
function inches(cm: number): string {
	const inch = cm / 2.54;
	return fraction(cm < 2.6 ? Math.max(1, Math.round(inch * 8)) / 8 : nearest(inch, cm < 7.7 ? 1 / 4 : cm < 20 ? 1 / 2 : 1));
}

function numbersIn(text: string): number[] {
	const all: number[] = [];
	for (let i = 0; i < text.length; i++) {
		const n = /[\d½¼¾⅓⅔⅛⅜⅝⅞]/.test(text[i]) ? numberAt(text, i) : null;
		if (!n) continue;
		all.push(n.value);
		i = n.end - 1;
	}
	return all;
}
/** "9 x 13" and "1 to 2" say how they belong together. */
const joined = (between: string, said: string[]) => said.join(/x|×|by/i.test(between) ? ' × ' : '–');
/** Said next to it already: "9-inch (23 cm)", "5cm/2in". */
const given = (before: string, behind: string, unit: RegExp) => unit.test(/^\s*[(/]\s*[^)]{0,24}/.exec(behind)?.[0] ?? '') || unit.test(/[^(]{0,16}[(/]\s*$/.exec(before)?.[0] ?? '');
/** "an 8-inch pan" is "a 20 cm pan". */
const articles = (text: string) => text.replace(/\b([Aa])n? (?=(\d+))/g, (_, a: string, n: string) => `${a}${/^(?:8|1[18]$)/.test(n) ? 'n' : ''} `);

export function lengthsIn(text: string, to: 'cm' | 'inch'): string {
	let out: string;
	if (to === 'cm') {
		const convert = (whole: string, a: string, between: string, at: number) => {
			const behind = text.slice(at + whole.length);
			if (given(text.slice(0, at), behind, /\d\s*[cm]m\b/i)) return whole;
			const said = numbersIn(a + between).map(metric);
			const unit = said.at(-1)!.slice(-2);
			const short = said.map((s, i) => (i < said.length - 1 && s.endsWith(unit) ? s.slice(0, -3) : s));
			return joined(between, short) + (PAN.test(behind) ? ` (${whole.trim()})` : '');
		};
		out = text.replace(INCHES, convert);
		if (out === text) out = text.replace(PAN_INCHES, convert);
	} else
		out = text.replace(CENTIMETERS, (whole: string, a: string, between: string, unit: string, at: number) => {
			const behind = text.slice(at + whole.length);
			if (given(text.slice(0, at), behind, /\d\s*-?(?:in(?:ch(?:es)?)?\b|["”″])|[½¼¾]\s*-?in/i)) return whole;
			const cm = numbersIn((a + between).replaceAll(',', '.')).map((v) => (/^m/i.test(unit) ? v / 10 : v));
			const said = joined(between, cm.map(inches));
			if (PAN.test(behind)) return `${said}-inch (${whole.trim()})`;
			const alone = !/^\s+\p{L}/u.test(behind) || /^\s+(?:apart|long|wide|thick|deep|tall|high|across|above|below|in|of|from|and|or|to|around|all)\b/i.test(behind);
			return alone ? `${said} inch${cm.at(-1)! > 2.6 ? 'es' : ''}` : `${said}-inch`;
		});
	return out === text ? text : articles(out);
}
