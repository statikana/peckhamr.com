/** Numbers as cooks write them: 1 1/2, 1½, 1-1/2, 1 and 1/2, "one and a half". And back again, as 1½. */

const GLYPHS: Record<string, number> = {
	'½': 1 / 2, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 1 / 4, '¾': 3 / 4, '⅕': 1 / 5, '⅖': 2 / 5, '⅗': 3 / 5, '⅘': 4 / 5,
	'⅙': 1 / 6, '⅚': 5 / 6, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8, '⅑': 1 / 9, '⅒': 1 / 10
};
const WORDS: Record<string, number> = {
	a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
	half: 1 / 2, quarter: 1 / 4, third: 1 / 3
};

export interface Numeral {
	value: number;
	end: number;
	/** "a" or "an": only a number where a thing to count comes next. */
	article?: true;
}

const glyphs = Object.keys(GLYPHS).join('');
// 80/20 is beef and 16/20 are shrimp: only what's on a spoon or a cup is a fraction.
const slashed = String.raw`(\d{1,2})\s?[/⁄]\s?(2|3|4|5|6|8|10|12|16)(?![\d/⁄]|\s?[/⁄])`;
const MIXED = new RegExp(String.raw`(\d{1,3})(?:\s?-\s?|\s+(?:and|&)\s+|\s+)${slashed}`, 'y');
const MIXED_GLYPH = new RegExp(String.raw`(\d{1,3})(?:\s?-\s?|\s+(?:and|&)\s+|\s*)([${glyphs}])`, 'y');
const SLASHED = new RegExp(slashed, 'y');
const GLYPH = new RegExp(`[${glyphs}]`, 'y');
const DIGITS = /(\d{1,3}(?:,\d{3})+|\d+)(?:([.,])(\d{1,3}))?(?![\d⁄]|[/.,]\d)/y;
const WORD = /((?:one|two|three)[ -](?:half|thirds?|fourths?|quarters?)|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|quarter|third)(?!\p{L}|-(?!inch|ounce|pound|cup|pint|quart|gallon))/iuy;
const AND_PART = /\s+and\s+(?:a|one)[\s-](half|quarter|third)(?!\p{L})/iuy;

function match(re: RegExp, text: string, at: number): RegExpExecArray | null {
	re.lastIndex = at;
	return re.exec(text);
}

/** The number that starts right here, if there is one. */
export function numberAt(text: string, at: number): Numeral | null {
	let m = match(MIXED, text, at);
	if (m && +m[2] < +m[3]) return { value: +m[1] + +m[2] / +m[3], end: at + m[0].length };
	if ((m = match(MIXED_GLYPH, text, at))) return { value: +m[1] + GLYPHS[m[2]], end: at + m[0].length };
	if ((m = match(SLASHED, text, at))) {
		const [top, bottom] = [m[1], +m[2]];
		// "11/2 cups" is 1 1/2 that lost its space on the way.
		const lost = top.length === 2 && +top > bottom && +top[1] < bottom && +top[1] > 0;
		return { value: lost ? +top[0] + +top[1] / bottom : +top / bottom, end: at + m[0].length };
	}
	if ((m = match(GLYPH, text, at))) return { value: GLYPHS[m[0]], end: at + 1 };
	if ((m = match(DIGITS, text, at))) return { value: Number(`${m[1].replaceAll(',', '')}.${m[3] ?? 0}`), end: at + m[0].length };
	if ((m = match(/\.\d{1,3}/y, text, at))) return { value: Number(m[0]), end: at + m[0].length };
	if ((m = match(WORD, text, at))) {
		const word = m[1].toLowerCase();
		const end = at + m[0].length;
		const [top, bottom] = word.split(/[ -]/);
		if (bottom) return { value: WORDS[top] * (WORDS[bottom.replace(/s$/, '')] ?? 1 / 4), end };
		const part = match(AND_PART, text, end);
		if (part) return { value: WORDS[word] + WORDS[part[1].toLowerCase()], end: end + part[0].length };
		if (word === 'a' || word === 'an') {
			// "a half", "a quarter"
			const next = match(/\s+(half|quarter|third)(?!\p{L})/iuy, text, end);
			return next ? { value: WORDS[next[1].toLowerCase()], end: end + next[0].length } : { value: 1, end, article: true };
		}
		return { value: WORDS[word], end };
	}
	return null;
}

const NICE: [number, string][] = [[0, ''], [1 / 8, '⅛'], [1 / 4, '¼'], [1 / 3, '⅓'], [3 / 8, '⅜'], [1 / 2, '½'], [5 / 8, '⅝'], [2 / 3, '⅔'], [3 / 4, '¾'], [7 / 8, '⅞'], [1, '']];

/** 1.5 as "1½". What isn't an eighth or a third is written with at most two decimals. */
export function fraction(n: number): string {
	const whole = Math.floor(n + 1e-9);
	const nice = NICE.find(([part]) => Math.abs(n - whole - part) < 0.004);
	if (!nice) return decimal(n);
	const up = nice[0] === 1 ? whole + 1 : whole;
	return nice[1] ? `${up || ''}${nice[1]}` : String(up);
}

export const decimal = (n: number) => String(Math.round(n * 100) / 100);

/** The multiple of a step that's nearest. */
export const nearest = (n: number, step: number) => Math.round(n / step) * step;
