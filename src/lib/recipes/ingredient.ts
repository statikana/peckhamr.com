/**
 * Reads a line of a list of ingredients: which amounts are in it, and which of them grow along when there's more to make.
 *
 *   1 1/2 cups (190g) all-purpose flour, sifted     one amount, given two ways
 *   2 (14.5 oz) cans diced tomatoes                 two of them, of a size that stays what it is
 *   4 chicken breasts (about 1 1/2 pounds)          both grow
 *
 * A line is kept as its parts, in order: words, and the amounts between them. The parts put back together are the line
 * as it was written, so nothing gets lost: what isn't understood is still there, as words.
 */
import { numberAt } from './numbers.ts';
import { G, isMass, isVolume, ML, STICK_G, unitAt, type Mass, type Unit, type Volume } from './units.ts';

/** One way an amount is given, as it stands in the line. */
export interface Way {
	min: number;
	/** The same as min, unless it's "2 to 3". */
	max: number;
	/** '' for things that are counted. */
	unit: Unit | '';
	/** "heaping" or "scant": more or less than a measure, nobody knows how much. */
	how?: string;
	text: string;
}

export interface Amount {
	/** The same amount in each unit the author gave: 1 1/2 cups, 190g. */
	ways: Way[];
	/** What stands before, between and after the ways. */
	around: string[];
	/** Does it grow along? Not the size of a can, and not "6 oz each". */
	scales: boolean;
	/** What one of them weighs, where there was only one: with two it needs an "each". */
	ofOne?: true;
}

export type Part = string | Amount;

export interface Ingredient {
	/** The line, as it was written. */
	raw: string;
	parts: Part[];
	/** Which part is the amount to measure, or -1. */
	main: number;
	/** The same amount again, further on in the line: "½ cup grated Parmesan (about 2 ounces)". */
	again: number;
	/** What it's an amount of: "all-purpose flour, sifted". */
	item: string;
}

const PACKED = 'can tin jar package packet pkg pack bag box block container carton bottle tub pouch envelope sachet tube punnet loaf'.split(' ');
const PIECES =
	'clove head bunch sprig stalk rib stick slice piece strip ear sheet ball bulb wedge scoop square bar cube rasher batch recipe pinch dash drop splash knob handful glug drizzle dollop sprinkle crown floret link rack spear stem dozen'.split(' ');
const FOODS =
	'egg yolk white onion shallot scallion leek potato tomato carrot parsnip turnip beet radish pepper chile chili chilli jalapeño jalapeno habanero serrano poblano cucumber courgette eggplant aubergine avocado lemon lime orange clementine grapefruit apple pear peach plum apricot banana mango pineapple kiwi fig date mushroom olive pickle gherkin anchovy fillet sausage chop steak breast thigh drumstick wing leg chicken duck turkey lobster crab prawn scallop shoulder roast loin tenderloin brisket ham tortilla base squash cabbage cauliflower lettuce nutmeg bun roll baguette bagel pita muffin croissant biscuit cracker cookie wafer crust shell pod leaf ladyfinger artichoke'.split(' ');

const IRREGULAR: Record<string, string> = { leaf: 'leaves', loaf: 'loaves', potato: 'potatoes', tomato: 'tomatoes', mango: 'mangoes', chilli: 'chillies', dozen: 'dozen' };
export const plural = (word: string) => IRREGULAR[word] ?? (/[^aeiou]y$/.test(word) ? `${word.slice(0, -1)}ies` : /(?:s|sh|ch|x)$/.test(word) ? `${word}es` : `${word}s`);
/** Both forms of a noun, with the noun: "leaves" is a leaf. */
const forms = (nouns: string[]) => new Map(nouns.flatMap((n) => [[n, n], [plural(n), n]] as [string, string][]));
const PACKS = forms(PACKED);
const COUNTED = forms([...PACKED, ...PIECES]);
const GROWN = forms(FOODS);

const SIZE = /^(?:extra[ -])?(?:large|medium|small|big|jumbo|medium-size[d]?)$/i;
const HOW = /[\s-]*(heaping|heaped|rounded|scant|generous|level(?:ed|led)?|(?:(?:lightly|firmly|loosely|tightly|well)[ -])?packed|full|good)\s+/iy;
const TO = /\s*-?\s*(?:[-–—]|\bto\b|\bor\b)\s*/iy;
const LENGTH = /[\s-]*(?:inch(?:es)?(?!\p{L})|in\.|[″”"]|(?:centi|milli)met(?:er|re)s?|[cm]m(?!\p{L}))|in(?!\p{L})/iuy;
const GAP = /[\s-]*/y;
const PLUS = /\s*(?:\+|\bplus\b|\band\b|&|\bminus\b)\s*/iy;
const APPROX = String.raw`(?:(?:about|approx(?:imately)?\.?|around|roughly|or|=|~|≈)\s*)*`;
const OPEN = new RegExp(String.raw`\s*[([]\s*${APPROX}`, 'iy');
const BETWEEN = new RegExp(String.raw`\s*(?:[/;,|=]|\bor\b)\s*${APPROX}|\s+`, 'iy');
const CLOSE = /\s*[)\]]/y;
const IN_BRACKETS = new RegExp(String.raw`[([]\s*${APPROX}$`, 'i');
const BESIDE = /\s*[/|=]\s*|\s+[–—-]\s+|\s+or\s+|\s+/iy;

function match(re: RegExp, text: string, at: number): RegExpExecArray | null {
	re.lastIndex = at;
	return re.exec(text);
}
const after = (re: RegExp, text: string, at: number) => at + (match(re, text, at)?.[0].length ?? 0);

/** The words from here on, up to where something else begins. */
const nextWords = (text: string, at: number) => (/^[^,;()]*/.exec(text.slice(at))?.[0] ?? '').toLowerCase().split(/[\s-]+/).filter(Boolean);

interface Read { way: Way; end: number }

/** A number with its unit, right here: "2-3 heaping tablespoons". Lengths and temperatures aren't amounts. */
function quantityAt(text: string, at: number, butter: boolean): Read | null {
	const n = numberAt(text, at);
	if (!n) return null;
	let { end } = n;
	let max = n.value;
	const to = match(TO, text, end);
	const upper = to && numberAt(text, end + to[0].length);
	if (to && upper && !upper.article && upper.value > n.value) {
		// "1 - 8 oz package" is one package, not one to eight ounces.
		const size = unitAt(text, after(GAP, text, upper.end));
		const pack = size && isMass(size.unit) && PACKS.has(nextWords(text, size.end)[0]) && !/to|or/i.test(to[0]);
		if (!pack) [max, end] = [upper.value, upper.end];
	}
	if (/^\s?(?:%|°|º|˚|degrees)/i.test(text.slice(end)) || match(LENGTH, text, end)) return null;
	// "1 x 400g tin" is a count, "9 x 13" isn't.
	const times = match(/\s?[x×]\s?/iy, text, end);
	if (times && numberAt(text, end + times[0].length)) {
		const size = numberAt(text, end + times[0].length)!;
		if (!unitAt(text, after(GAP, text, size.end))) return null;
	}
	// "half a cup", "½ of a lemon"
	if (n.value < 1) end = after(/\s+(?:of\s+)?an?(?=\s)/iy, text, end);
	const how = match(HOW, text, end);
	const measured = how && unitAt(text, end + how[0].length);
	const found = measured || unitAt(text, after(GAP, text, end));
	const way: Way = { min: n.value, max, unit: '', text: '' };
	if (found && (found.unit !== 'stick' || butter)) {
		way.unit = found.unit;
		if (measured && !/level|full|good/i.test(how[1])) way.how = how[1].toLowerCase();
		end = found.end;
		// "1 cup to 1 1/2 cups", "450g-500g"
		const more = match(TO, text, end);
		const last = more && !way.how && max === n.value && !/or/i.test(more[0]) ? quantityAt(text, end + more[0].length, butter) : null;
		const most = last && inUnit(last.way, way.unit);
		if (most && most > max) [way.max, end] = [most, last.end];
	} else if (n.article) {
		const next = nextWords(text, end).slice(0, 4);
		if (/^(few|little|couple|bit|lot|touch|good)$/.test(next[0] ?? '') || !next.some((w) => COUNTED.has(w) || GROWN.has(w) || SIZE.test(w))) return null;
	}
	way.text = text.slice(at, end);
	return { way, end };
}

/** What a way comes to in another unit of the same sort, or null. */
function inUnit(way: Way, unit: Unit | ''): number | null {
	if (!unit || !way.unit) return null;
	if (isVolume(way.unit) && isVolume(unit)) return (way.max * ML[way.unit]) / ML[unit];
	if (isMass(way.unit) && isMass(unit)) return (way.max * G[way.unit]) / G[unit];
	return way.unit === unit ? way.max : null;
}

/** With what's added to it or taken off: "1 cup plus 2 tablespoons", "2 cups minus 1 tablespoon", "1 lb 8 oz". */
function wayAt(text: string, at: number, butter: boolean, sums = true): Read | null {
	const first = quantityAt(text, at, butter);
	if (!first?.way.unit || first.way.how || !sums) return first;
	const { way } = first;
	let { end } = first;
	for (;;) {
		const plus = match(PLUS, text, end);
		const next = quantityAt(text, plus ? end + plus[0].length : after(/,?\s*/y, text, end), butter);
		if (!next?.way.unit || next.way.how) break;
		const more = inUnit(next.way, way.unit);
		if (more === null || (!plus && !(way.unit === 'lb' && next.way.unit === 'oz' && more < 1))) break;
		const change = /minus/i.test(plus?.[0] ?? '') ? -more : more;
		if (way.min + change <= 0) break;
		way.min += change;
		way.max += change;
		end = next.end;
	}
	way.text = text.slice(at, end);
	return { way, end };
}

const gramsOf = (w: Way) => (w.unit === 'stick' ? w.max * STICK_G : w.max * G[w.unit as Mass]);

/** Can these be the same amount? A cup of anything weighs between 8 and 500 grams, and a British pint is a fifth more. */
function alike(a: Way, b: Way): boolean {
	if (!a.unit || !b.unit) return false;
	const [va, vb] = [isVolume(a.unit), isVolume(b.unit)];
	if (va && vb) return Math.abs((a.max * ML[a.unit as Volume]) / (b.max * ML[b.unit as Volume]) - 1) < 0.3;
	if (!va && !vb) return Math.abs(gramsOf(a) / gramsOf(b) - 1) < 0.2;
	const [volume, mass] = va ? [a, b] : [b, a];
	const cup = gramsOf(mass) / ((volume.max * ML[volume.unit as Volume]) / ML.cup);
	return cup > 8 && cup < 500;
}

/** An amount with the other ways it's given right behind it: "1 cup (240ml)", "200g/7oz", "6 tablespoons / 85 grams". */
export function amountAt(text: string, at: number, butter: boolean, sums = true): { amount: Amount; end: number } | null {
	const first = wayAt(text, at, butter, sums);
	if (!first) return null;
	const amount: Amount = { ways: [first.way], around: ['', ''], scales: true };
	let { end } = first;
	if (!first.way.unit) return { amount, end };
	const add = (read: Read, from: number) => {
		amount.around.splice(-1, 1, text.slice(end, from), '');
		amount.ways.push(read.way);
		end = read.end;
	};
	for (;;) {
		const open = match(OPEN, text, end);
		if (open) {
			const before = { ways: amount.ways.length, end };
			let at = end + open[0].length;
			for (;;) {
				const read = wayAt(text, at, butter);
				if (!read || !alike(first.way, read.way)) break;
				add(read, at);
				at = after(BETWEEN, text, end);
			}
			const close = amount.ways.length > before.ways ? match(CLOSE, text, end) : null;
			if (close) {
				amount.around[amount.around.length - 1] = close[0];
				end += close[0].length;
				// Something could follow the bracket, but what it closed is complete.
				return { amount, end };
			}
			amount.ways.length = before.ways;
			amount.around.length = before.ways + 1;
			amount.around[before.ways] = '';
			end = before.end;
			return { amount, end };
		}
		const beside = match(BESIDE, text, end);
		const read = beside && wayAt(text, end + beside[0].length, butter);
		if (!beside || !read || !alike(first.way, read.way) || amount.ways.some((w) => w.unit === read.way.unit)) return { amount, end };
		add(read, end + beside[0].length);
	}
}

const LEAD =
	/^(?:(?:about|approx(?:imately)?\.?|around|roughly|up to|at least|nearly|almost|additional|another|optional:?|plus|for (?:serving|garnish|dusting|the pan|greasing)[:,]?)\s+|(?:(?:finely|freshly)\s+)?(?:(?:grated|squeezed|strained)\s+)?(?:(?:juice|zest|peel|rind)\s+(?:(?:and|&|plus)\s+)?)+(?:(?:of|from)\s+|(?=[\d½¼])))+/i;
const OF_ONE = /\b(?:juice|zest|peel|rind)\s+(?:of|from)\s*$/i;
const EACH_BEFORE = /\b(?:each|per|every|into)\b[^,;()]*$/i;
const EACH_AFTER = /^[^,;()]*?\b(?:(?:each|apiece|a piece)\s*(?:$|[),;])|per\b)/i;
const COUNTS_BEFORE = /(?:[(+,]|\b(?:from|about|plus|and|or|approx(?:imately)?\.?|around|roughly|need))\s*$/i;
/** What's served as a piece doesn't weigh this little: "4 salmon fillets (6 oz)" are 6 oz each. */
const PORTION = /\b(?:fillets?|steaks?|chops?|breasts?)\b/i;

/** Ticks, dots and dashes that came along with the line. */
const tidy = (line: string) => line.replace(/[\s\u00a0\u200b]+/g, ' ').replace(/^\s*(?:[•▢☐□◦‣·]|[-–—*](?=\s)|\[[ x]?\])\s*/i, '').trim();

const LEADING_PAREN = /^\s*\([^)]*\)\s*/;
const LEADING_LENGTH = /^[\d\s./½¼¾⅓⅔⅛-]+(?:inch(?:es)?|in|cm|mm|["”″])\b[.\s-]*(?:\/\s*[\d.½¼¾]+\s*(?:inch(?:es)?|in|cm|mm)\s+)?/i;

/** "(8 oz) package of cream cheese, cold" is cream cheese, cold. */
function bare(text: string): string {
	let left = text.replace(/^[\s,)\]-]+/, '');
	for (let before = ''; before !== left; ) {
		before = left;
		const size = amountAt(left, 0, false);
		if (size?.amount.ways[0].unit) left = left.slice(size.end).trim();
		left = left.replace(LEADING_PAREN, '').replace(LEADING_LENGTH, '').replace(/^(?:of|an?|x|weight|few|heaping|standard)[\s,]+/i, '').replace(/^packed\s*,\s*/i, 'packed ');
		const [, big = '', noun = ''] = /^((?:[\p{L}-]*(?:large|medium|small|big|sized))\s+)?([\p{L}]+)\.?(?=[\s(]+[\p{L}(])/iu.exec(left) ?? [];
		if (COUNTED.has(noun.toLowerCase())) left = left.slice(big.length + noun.length).replace(/^[.\s]+/, '');
	}
	return left.trim();
}

/** A line about one thing that doesn't say it's one: "7g sachet yeast", "1-inch piece of ginger", "small pack parsley". */
function impliedOne(raw: string, start: number, butter: boolean): Ingredient | null {
	let from = after(/an?\s+/iy, raw, start);
	const n = numberAt(raw, from);
	let one = false;
	let pack: { amount: Amount; end: number } | undefined;
	if (n) {
		const to = match(TO, raw, n.end);
		const end = (to && numberAt(raw, n.end + to[0].length)?.end) || n.end;
		// "1 1/4-oz. envelope yeast" is one of a quarter: that's how yeast and gelatin are sold.
		const quarter = /^1 (?=(?:1[/⁄]4|¼)[\s-]?(?:oz|ounce)\b.*(?:yeast|gelatin))/i.exec(raw.slice(from));
		if (quarter) from += quarter[0].length;
		const size = amountAt(raw, from, butter);
		if (size?.amount.ways[0].unit && PACKS.has(nextWords(raw, size.end)[0])) pack = size;
		one = !!pack || !!match(LENGTH, raw, end);
	} else {
		const [first = '', second = ''] = nextWords(raw, from);
		one = COUNTED.has(first) || first === 'thumb' || (SIZE.test(first) && COUNTED.has(second));
	}
	if (!one) return null;
	const amount: Amount = { ways: [{ min: 1, max: 1, unit: '', text: raw.slice(start, from) }], around: ['', ''], scales: true };
	if (pack) pack.amount.scales = false;
	const rest = pack ? [pack.amount, raw.slice(pack.end)] : [raw.slice(from)];
	return { raw, parts: [...(start ? [raw.slice(0, start)] : []), amount, ...rest], main: start ? 1 : 0, again: -1, item: bare(raw.slice(from)) };
}

/** "Flour, 2 cups", "Butter 100g", "Sugar – 1 cup". */
function amountLast(raw: string, butter: boolean): Ingredient | null {
	for (let i = 1; i < raw.length; i++) {
		if (!/[\s(:–—-]/.test(raw[i - 1]) || /\s/.test(raw[i])) continue;
		const found = amountAt(raw, i, butter);
		if (!found?.amount.ways[0].unit || EACH_AFTER.test(raw.slice(found.end))) continue;
		const parts: Part[] = [raw.slice(0, i), found.amount];
		if (found.end < raw.length) parts.push(raw.slice(found.end));
		return { raw, parts, main: 1, again: -1, item: raw.slice(0, i).replace(/[\s,:;(–—-]+$/, '') };
	}
	return null;
}

export function readIngredient(line: string): Ingredient {
	const raw = tidy(line);
	const butter = /butter|margarine|shortening|\blard\b/i.test(raw);
	const lead = LEAD.exec(raw)?.[0].length ?? 0;
	for (const start of lead ? [lead, 0] : [0]) {
		const one = impliedOne(raw, start, butter);
		if (one) return one;
		const main = amountAt(raw, start, butter);
		if (main) return withRest(raw, start, main, butter);
	}
	return amountLast(raw, butter) ?? { raw, parts: raw ? [raw] : [], main: -1, again: -1, item: raw };
}

/** The main amount, and what else is counted or measured in the rest of the line. */
function withRest(raw: string, start: number, main: { amount: Amount; end: number }, butter: boolean): Ingredient {
	const parts: Part[] = start ? [raw.slice(0, start)] : [];
	const line: Ingredient = { raw, parts, main: parts.length, again: -1, item: '' };
	parts.push(main.amount);
	const [first] = main.amount.ways;
	let done = main.end;
	for (let i = main.end; i < raw.length; i++) {
		if (/[\p{L}\p{N}.⁄]/u.test(raw[i - 1]) || !/[\p{L}\p{N}.]/u.test(raw[i])) continue;
		let found = amountAt(raw, i, butter);
		if (!found) continue;
		const before = raw.slice(main.end, i);
		// The same again, in brackets: "½ cup grated Parmesan (about 2 ounces)".
		const inBrackets = IN_BRACKETS.test(before) && /^\s*[)\]]/.test(raw.slice(found.end));
		const again = inBrackets && line.again < 0 && alike(first, found.amount.ways[0]) && !main.amount.ways.some((w) => w.unit === found!.amount.ways[0].unit);
		// Or how it's divided, and then a sum isn't added up: "(3 1/2 cups + 1/2 cup)".
		if (!again) found = amountAt(raw, i, butter, false)!;
		const { amount, end } = found;
		const behind = raw.slice(end);
		const [way] = amount.ways;
		if (!way.unit) {
			// A bare number only counts where it's said to: "(from 2 lemons)", "plus 1 egg yolk", "juice of 2", "(about 4)".
			const next = nextWords(raw, end).slice(0, 3);
			const about = /[([]\s*(?:about|approx(?:imately)?\.?|around|roughly)\s*$/i.test(before) && /^\s*[)\]]/.test(behind);
			const counted = about || OF_ONE.test(before) || (COUNTS_BEFORE.test(before) && next.some((w) => SIZE.test(w) || COUNTED.has(w) || GROWN.has(w)));
			i = end - 1;
			if (!counted || numberAt(raw, i)?.article) continue;
			amount.scales = !EACH_AFTER.test(behind);
		} else {
			if (again) line.again = parts.length + (i > done ? 1 : 0);
			else sizeOrTotal(amount, first, before, behind);
			i = end - 1;
		}
		const from = end - written([amount]).length;
		if (from > done) parts.push(raw.slice(done, from));
		parts.push(amount);
		done = end;
	}
	if (done < raw.length) parts.push(raw.slice(done));
	line.item = (first.how?.includes('packed') ? 'packed ' : '') + bare(raw.slice(main.end));
	return line;
}

/** Whether an amount in the rest of the line is of all of it together, or of one of them. */
function sizeOrTotal(amount: Amount, first: Way, before: string, behind: string) {
	const [way] = amount.ways;
	const words = before.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
	// "8-ounce package", "cut into 2-ounce pieces", "6 oz each", "3/4 of an 8 oz package"
	if (/[\p{N}]\s?-\s?\p{L}/u.test(way.text) || EACH_BEFORE.test(before) || EACH_AFTER.test(behind) || PACKS.has(nextWords(behind, 0)[0])) amount.scales = false;
	if (!amount.scales || first.unit) return;
	// "2 (14.5 oz) cans", "1 large (about 8 oz) sweet potato": it's the size as long as it isn't said of what.
	const named = words.some((w) => COUNTED.has(w) || GROWN.has(w)) || !/\p{L}/u.test(behind.replace(/^[^)\]]*[)\]]/, '').split(/[,;]/)[0]);
	const inPack = PACKS.has(words.filter((w) => w !== 'about').at(-1) ?? '');
	const portion = PORTION.test(before) && isMass(way.unit as Unit) && first.min >= 2 && gramsOf(way) / first.min < 70;
	if (!named || inPack || portion) amount.scales = false;
	else if (first.max === 1 && isMass(way.unit as Unit)) [amount.scales, amount.ofOne] = [false, true];
}

/** The line as it was written, from its parts. */
export const written = (parts: Part[]) => parts.map((p) => (typeof p === 'string' ? p : p.around.map((s, i) => s + (p.ways[i]?.text ?? '')).join(''))).join('');

/** "For the sauce:", and not an ingredient. */
export function headingOf(line: string): string | null {
	const text = tidy(line).replace(/^(?:\*\*|__|#+\s*)|(?:\*\*|__)$/g, '').trim();
	if (!text || /\d|[¼½¾⅓⅔⅛]/.test(text) || text.length > 60) return null;
	if (/:$/.test(text)) return text.slice(0, -1).replace(/[*_]+$/, '').trim() || null;
	if (/^for the [\p{L}\s&’'-]+$/iu.test(text) && text.split(' ').length <= 6) return text;
	return /^[\p{Lu}\s&’'-]{4,}$/u.test(text) && text.split(' ').length <= 5 ? text : null;
}

/** "can" or "cans", for this many. Not done while the noun is still to come: "2 (14 oz) cans". */
export function fitNoun(text: string, many: boolean): { text: string; done: boolean } {
	const start = /^(?:[\s)\]–—×-]|\([^)]*\))*/.exec(text)![0].length;
	const phrase = /^[^,;([]*/.exec(text.slice(start))![0];
	const words = [...phrase.matchAll(/[\p{L}]+/gu)];
	const noun = words.find((w) => COUNTED.has(w[0].toLowerCase())) ?? words.filter((w) => GROWN.has(w[0].toLowerCase())).at(-1);
	if (!noun) {
		// "2 rutabagas" by half: a plural is easy to see, even of something that isn't known here.
		const last = words.at(-1);
		const one = !many && last && /[^su]s$/.test(last[0]) && start + last.index + last[0].length;
		return { text: one ? text.slice(0, one - 1) + text.slice(one) : text, done: words.some((w) => !SIZE.test(w[0])) };
	}
	const [word] = noun;
	const at = start + noun.index;
	const base = (COUNTED.get(word.toLowerCase()) ?? GROWN.get(word.toLowerCase()))!;
	const right = many ? plural(base) : base;
	const cased = word.length > 1 && word === word.toUpperCase() ? right.toUpperCase() : /^\p{Lu}/u.test(word) ? right[0].toUpperCase() + right.slice(1) : right;
	return { text: text.slice(0, at) + cased + text.slice(at + word.length), done: true };
}
