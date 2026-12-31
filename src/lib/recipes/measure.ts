/**
 * How a line of ingredients is shown: for this many times the recipe, in the units that were chosen.
 *
 * In grams and milliliters:
 * - A weight the author gives wins over the table's.
 * - Liquids are in milliliters, the rest in grams. What has no known weight stays in milliliters: no grams are made up.
 * - Up to three spoons of a liquid, less than 10 grams, and two spoons of salt, spice or baking powder stay in spoons.
 *   No jug or kitchen scale does those well.
 * In cups and spoons:
 * - What's bought by the pound or the block stays in pounds and ounces, and butter goes by the stick.
 */
import { heatIn, lengthsIn } from './heat.ts';
import { fitNoun, type Amount, type Ingredient, type Part, type Way } from './ingredient.ts';
import { decimal, fraction, nearest, numberAt } from './numbers.ts';
import { cupsAndSpoons, G, grams, isMass, isMetric, isVolume, milliliters, ML, ounces, say, STICK_G, sticks, term, unitAt, type Mass, type Term, type Volume } from './units.ts';
import { isCut, nameOf, weightOf, type Weight } from './weights.ts';

/** What the whole recipe is shown in. */
export type Units = 'written' | 'cups' | 'grams';
/** What one amount can be shown in. */
export type Choice = 'written' | 'cups' | 'sticks' | 'g' | 'ml' | 'oz';

export interface View {
	units: Units;
	times: number;
}
export interface Piece {
	text: string;
	/** The amount to measure, or another amount that changed along. */
	is?: 'main' | 'amount';
}
export interface Shown {
	pieces: Piece[];
	/** "exactly 1½: beat the last one and use half" */
	note?: string;
	/** There's a number in it that couldn't be read, and there's more or less to make than it says. */
	unread?: true;
}

/** ½ for 1/2 and for 0.5 teaspoon, and a space in 190g. */
export function pretty(text: string): string {
	let out = '';
	for (let i = 0; i < text.length; i++) {
		const n = /[\d.]/.test(text[i]) && !/[\p{L}\d.,/]/u.test(text[i - 1] ?? '') ? numberAt(text, i) : null;
		const said = n && text.slice(i, n.end);
		if (!said) {
			out += text[i];
			continue;
		}
		const unit = /\./.test(said) && unitAt(text, n.end + (text[n.end] === ' ' ? 1 : 0))?.unit;
		// A can does say 14.5 oz.
		const nice = /[/⁄½⅓⅔¼¾⅛⅜⅝⅞]/.test(said) || (unit && !isMetric(unit) && n.value < 4 && !fraction(n.value).includes('.'));
		out += nice ? fraction(n.value) : said;
		i = n.end - 1;
	}
	return out.replace(/(\d)(g|kg|ml|cl|dl|l|oz|lbs?|tsp|tbsp|cups?)(?!\p{L})/giu, '$1 $2').replace(/(\d|[½⅓⅔¼¾⅛⅜⅝⅞])\s*-\s*(?=\d|[½⅓⅔¼¾⅛⅜⅝⅞])/g, '$1–');
}

/** Words around the amounts, with their pans and temperatures. */
export function words(text: string, units: Units): string {
	if (units === 'written') return pretty(text);
	return pretty(units === 'grams' ? lengthsIn(heatIn(text, 'C'), 'cm') : lengthsIn(heatIn(text, 'F'), 'inch'));
}

function between(low: Term[], high: Term[]): string {
	if (say(low) === say(high)) return say(low);
	const [a, b] = [low[0], high[0]];
	const same = low.length === 1 && high.length === 1 && a.n && a.unit.replace(/s$/, '') === b.unit.replace(/s$/, '');
	return same ? `${a.n}–${b.n} ${b.unit}` : `${say(low)} to ${say(high)}`;
}
const range = (min: number, max: number, how: (n: number) => Term[]) => between(how(min), how(max));

/** "4–6 tbsp" is easier to read than "¼ cup to ¼ cup + 2 tbsp". */
function spoonRange(min: number, max: number): string {
	const [low, high] = [cupsAndSpoons(min), cupsAndSpoons(max)];
	const plain = between(low, high);
	if (min === max || !/ to /.test(plain)) return plain;
	for (const [unit, tsp, step, most] of [['tbsp', 3, 1 / 2, 8], ['tsp', 1, 1 / 4, 6]] as const) {
		const [a, b] = [nearest(min / tsp, step), nearest(max / tsp, step)];
		if (a >= 1 && b <= most && Math.abs((a * tsp) / min - 1) < 0.05 && Math.abs((b * tsp) / max - 1) < 0.05) return between([term(a, unit)], [term(b, unit)]);
	}
	return plain;
}

/** "heaping" could be anything, "packed" is just how it's measured. */
const vague = (w: Way) => !!w.how && !w.how.includes('packed');

const isUS = (w: Way) => !!w.unit && w.unit !== 'stick' && !isMetric(w.unit);
const volume = (w: Way) => !!w.unit && isVolume(w.unit);
const mass = (w: Way) => w.unit === 'stick' || (!!w.unit && isMass(w.unit));

/** In milliliters or in grams, whichever it is. */
function base(w: Way, times: number): [number, number] {
	const one = w.unit === 'stick' ? STICK_G : (ML[w.unit as Volume] ?? G[w.unit as Mass]);
	return [w.min * one * times, w.max * one * times];
}

/** The way the author wrote it, for more or less of it. */
function asWritten(w: Way, times: number): string {
	if (times === 1) return pretty(w.text);
	const [min, max] = base(w, times);
	const plain = (unit: string, step = 1 / 4) => range(w.min * times, w.max * times, (n) => [term(nearest(n, step) || step, unit)]);
	if (w.how) return plain(w.unit).replace(/ (?=\S+$)/, ` ${w.how} `);
	switch (w.unit) {
		case 'tsp': case 'tbsp': case 'cup':
			return spoonRange(min / ML.tsp, max / ML.tsp);
		case 'floz':
			return plain('fl oz');
		case 'pint': case 'quart': case 'gallon':
			return (w.min * times * 8) % 1 ? spoonRange(min / ML.tsp, max / ML.tsp) : plain(w.unit, 1 / 8);
		case 'cl': case 'dl':
			return `${decimal(w.min * times)}${w.max > w.min ? `–${decimal(w.max * times)}` : ''} ${w.unit}`;
		case 'ml': case 'l':
			return range(min, max, milliliters);
		case 'oz': case 'lb':
			return range(min, max, ounces);
		case 'stick':
			return range(min, max, sticks);
		default:
			return range(min, max, grams);
	}
}

type Other = Exclude<Choice, 'written'>;
const FAMILY: Record<Other, string[]> = { cups: ['tsp', 'tbsp', 'cup'], sticks: ['stick'], g: ['g', 'kg'], ml: ['ml', 'l'], oz: ['oz', 'lb'] };
/** From milliliters for cups and ml, and from grams for the others. */
const SAY: Record<Other, (min: number, max: number) => string> = {
	cups: (min, max) => spoonRange(min / ML.tsp, max / ML.tsp),
	sticks: (min, max) => range(min, max, sticks),
	g: (min, max) => range(min, max, grams),
	ml: (min, max) => range(min, max, milliliters),
	oz: (min, max) => range(min, max, ounces)
};

/** An amount in another unit, from the closest of the ways the author gave it. Null if it can't be said that way. */
function inChoice(ways: Way[], choice: Choice, weight: Weight | null, times: number): string | null {
	if (choice === 'written' || vague(ways[0])) return null;
	const own = ways.find((w) => FAMILY[choice].includes(w.unit));
	if (own) return asWritten(own, times);
	const byVolume = choice === 'cups' || choice === 'ml';
	const metric = choice === 'g' || choice === 'ml';
	// A pint isn't the same everywhere, so it only counts where there's nothing else.
	const far = (w: Way) => (w.unit === 'pint' ? 2 : 0) + (w.unit !== 'stick' && isMetric(w.unit as Volume) === metric ? 0 : 1);
	const direct = ways.filter(byVolume ? volume : mass).sort((a, b) => far(a) - far(b))[0];
	if (direct) return SAY[choice](...base(direct, times));
	const other = ways.find(byVolume ? mass : volume);
	if (!other || !weight?.cup) return null;
	const by = byVolume ? ML.cup / weight.cup : weight.cup / ML.cup;
	const [min, max] = base(other, times);
	return SAY[choice](min * by, max * by);
}

/** All the ways, with what stands between them. */
const asGiven = (amount: Amount, times: number) => amount.around.map((s, i) => s + (amount.ways[i] ? asWritten(amount.ways[i], times) : '')).join('');

const isButter = (weight: Weight | null) => weight?.name === 'butter' || weight?.name === 'margarine';

/** What an amount is shown in when nobody picked one for it. */
function pick(ways: Way[], units: Units, weight: Weight | null, item: string, times: number, size: boolean): Choice {
	if (units === 'written' || vague(ways[0])) return 'written';
	const spoons = ways.filter(volume).map((w) => base(w, times)[1] / ML.tsp)[0];
	if (size && spoons < 12) return 'written';
	if (units === 'cups') {
		// A bottle says 750 ml everywhere.
		if (size) return ways.some(mass) ? 'oz' : 'written';
		if (isButter(weight) || ways.some((w) => w.unit === 'stick')) return 'sticks';
		if (weight?.kind === 'whole' && !isCut(item) && ways.some((w) => mass(w) && isUS(w))) return 'oz';
		if (spoons !== undefined) return 'cups';
		if (weight?.cup && (weight.kind !== 'whole' || isCut(item))) return 'cups';
		return base(ways[0], times)[1] < 15 ? 'written' : 'oz';
	}
	const metric = ways.find((w) => w.unit && isMetric(w.unit));
	if (size) return ways.some(mass) ? 'g' : 'ml';
	const given = metric && (isVolume(metric.unit as Volume) ? 'ml' : 'g');
	if (weight?.kind === 'pour') return given ?? (spoons < 11.9 ? 'cups' : 'ml');
	const little = spoons !== undefined && spoons < (weight?.kind === 'spoon' ? 6.1 : 11.9);
	if (weight?.kind === 'spoon' && little) return 'cups';
	const weighed = ways.filter(mass).map((w) => base(w, times)[1])[0] ?? (weight?.cup && spoons !== undefined ? (spoons / 48) * weight.cup : undefined);
	if (weighed !== undefined) return weighed >= 9.5 || !little ? 'g' : 'cups';
	return little || weight?.kind === 'spoon' ? 'cups' : 'ml';
}

const EGG = /^\s*(?:(?:extra|large|medium|small|jumbo|whole|free-range|organic|fresh|cold|raw|beaten)[\s-]+)*(?:eggs?|egg\s+(?:yolks?|whites?)|yolks?|whites?)\b/i;
const WHOLE = /^\s*(?:(?:big|large|small|good|generous)\s+)?(?:pinch|dash|drop|splash|handful|drizzle|glug|knob|sprinkle)(?:es|s)?\b/i;

/** How many there are, as they're cut: 1½ onions, but whole eggs. `size` is what comes next: "14-oz cans". */
function counted(w: Way, view: View, behind: string, size: boolean): { text: string; many: boolean; note?: string } {
	const { times } = view;
	const [min, max] = [w.min * times, w.max * times];
	// "4 × 14-oz cans", and not "4 14-oz cans".
	const by = size ? ' ×' : '';
	if (times === 1) return { text: pretty(w.text).replace(/(?<=\d)(?=\s*$)/, view.units === 'written' ? '' : by), many: max > 1 };
	const whole = EGG.test(behind) || WHOLE.test(behind);
	const round = (n: number) => (whole ? Math.max(1, Math.round(n)) : n >= 10 ? Math.round(n) : n >= 4 ? nearest(n, 1 / 2) : n);
	const parts = min < 1 ? [0, 1 / 8, 1 / 4, 1 / 3, 3 / 8, 1 / 2, 5 / 8, 2 / 3, 3 / 4, 7 / 8, 1] : [0, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4, 1];
	const near = (n: number) => fraction(parts.map((part) => Math.floor(n) + part).filter(Boolean).reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a)));
	const [low, high, exact] = [near(round(min)), near(round(max)), near(min)];
	const half = !/½$/.test(exact) ? '' : exact === '½' ? ': beat it and use half' : ': beat the last one and use half of it';
	const note = EGG.test(behind) && min === max && exact !== low ? `exactly ${exact}${half}` : undefined;
	return { text: `${low}${high === low ? '' : `–${high}`}${by}${/^\s/.test(behind) ? '' : ' '}`, many: round(max) > 1, note };
}

/** What it's an amount of, further on in the line: "(or ½ teaspoon almond extract)" has a name of its own. */
const itemOf = (line: Ingredient, i: number): string => {
	const next = line.parts[i + 1];
	const own = i !== line.main && typeof next === 'string' ? nameOf(next.replace(/^[\s)\]]+/, '')) : '';
	return own && weightOf(own) ? own : line.item;
};

export function showIngredient(line: Ingredient, view: View, choice?: Choice): Shown {
	const { times, units } = view;
	const parts = [...line.parts];
	const shown: Shown = { pieces: [] };
	const again = line.again < 0 ? undefined : (parts[line.again] as Amount);
	const own = line.main < 0 ? undefined : (parts[line.main] as Amount);
	const ways = own && [...own.ways, ...(again?.ways ?? [])];
	const weight = own?.ways[0].unit ? weightOf(line.item) : null;

	let main: string | null = null;
	if (own?.ways[0].unit) {
		const auto = pick(ways!, units, weight, line.item, times, false);
		for (const c of choice ? [choice, auto] : [auto]) if ((main ??= inChoice(ways!, c, weight, times)) || c === 'written') break;
		// Said in another unit, the rest of what the author gave for it isn't needed any more.
		const still = units === 'cups' && !choice && auto !== 'written' && FAMILY[auto].includes(own.ways[0].unit);
		if (main !== null && again && !still) {
			const [before, behind] = [parts[line.again - 1], parts[line.again + 1]];
			if (typeof before === 'string') parts[line.again - 1] = before.replace(/\s*[([][^([]*$/, '');
			if (typeof behind === 'string') parts[line.again + 1] = behind.replace(/^\s*[)\]]/, '');
			parts[line.again] = '';
		}
	}

	const add = (text: string, is?: Piece['is']) => text && shown.pieces.push(is ? { text, is } : { text });
	for (let i = 0; i < parts.length; i++) {
		const part = parts[i];
		if (typeof part === 'string') {
			// "2 - 15 oz cans" are two of them.
			add(/^\s*[-–—]\s*$/.test(part) && typeof parts[i + 1] === 'object' ? ' × ' : words(part, units));
			continue;
		}
		const is = i === line.main ? 'main' : 'amount';
		const [first] = part.ways;
		const grow = part.scales ? times : 1;
		if (!first.unit) {
			const [next, then] = [parts[i + 1] ?? '', parts[i + 2]];
			const behind = typeof next === 'string' ? next : '';
			const n = counted(first, { units, times: grow }, behind, typeof next === 'object' || /^\s*[\d½¼¾]/.test(behind) || (!behind.trim() && !!then));
			add(n.text, is);
			shown.note ??= n.note;
			// "can" or "cans"
			for (let j = i + 1; n.many !== first.max > 1 && j < parts.length; j++) {
				const text = parts[j];
				if (typeof text !== 'string') continue;
				const fit = fitNoun(text, n.many);
				parts[j] = fit.text;
				if (fit.done) break;
			}
			continue;
		}
		if (is === 'main' && main !== null) add(main, is);
		else {
			const item = itemOf(line, i);
			const w = weightOf(item);
			const size = !part.scales && !part.ofOne;
			// What four potatoes weigh doesn't come in cups.
			const how = units === 'cups' && own && !own.ways[0].unit && part.ways.some(mass) ? 'oz' : pick(part.ways, units, w, item, grow, size);
			let text = is === 'main' || part === again ? null : inChoice(part.ways, how, w, grow);
			if (size) text = text?.replace(/^\d{2,}(?= g$)/, (n) => String(nearest(+n, 5))) ?? null;
			add(text ?? asGiven(part, grow), is);
		}
		const count = own?.ways[0].max ?? 1;
		if (part.ofOne && count * times > 1) add(' each');
	}
	// "¾ of an 8 oz package", but "of a 225 g" one
	shown.pieces.forEach((p, i, all) => {
		const before = all[i - 1]?.text.trim() ? all[i - 1] : all[i - 2];
		if (before && p.is && /^\d/.test(p.text)) before.text = before.text.replace(/\ban?(?=\s*$)/, /^8/.test(p.text) ? 'an' : 'a');
	});
	if (times !== 1 && line.main < 0 && /[\d½⅓⅔¼¾⅛]|\b(?:few|some|couple)\b/i.test(line.raw)) shown.unread = true;
	return shown;
}

export const textOf = (shown: Shown) => shown.pieces.map((p) => p.text).join('').replace(/\s+/g, ' ').trim();

/** An amount in the text of a step. */
export function showAmount(amount: Amount, item: string, { times, units }: View): string {
	const weight = weightOf(item);
	return inChoice(amount.ways, pick(amount.ways, units, weight, item, times, false), weight, times) ?? asGiven(amount, times);
}

/** A line up to the end of the thing's name, to stand under a step: "2 (410 g) cans diced tomatoes". */
export function brief(line: Ingredient, shown: Shown): string {
	const text = textOf(shown);
	const name = pretty(nameOf(line.item));
	const at = name ? text.indexOf(name) : -1;
	// "onion" may have become "onions".
	return at < 0 ? text : text.slice(0, at + name.length) + /^\p{L}*/u.exec(text.slice(at + name.length))![0];
}

/** What the main amount of a line can be shown in, each once. */
export function choicesFor(line: Ingredient, times: number): { choice: Choice; text: string }[] {
	const own = line.main < 0 ? undefined : (line.parts[line.main] as Amount);
	if (!own?.ways[0].unit || vague(own.ways[0])) return [];
	const again = line.again < 0 ? [] : (line.parts[line.again] as Amount).ways;
	const weight = weightOf(line.item);
	const all: { choice: Choice; text: string }[] = [{ choice: 'written', text: asGiven(own, times) }];
	const liquid = weight?.kind === 'pour' || own.ways.some((w) => volume(w) && isMetric(w.unit as Volume));
	const choices: Choice[] = isButter(weight) ? ['sticks', 'cups', 'g', 'oz'] : liquid || !weight?.cup ? ['cups', 'ml', 'g', 'oz'] : ['cups', 'g', 'oz', 'ml'];
	for (const choice of choices) {
		const text = inChoice([...own.ways, ...again], choice, weight, times);
		// An eighth of an ounce of salt isn't something to choose.
		if (text && !all.some((a) => a.text === text) && !(choice === 'oz' && /^[⅛⅜¼]/.test(text))) all.push({ choice, text });
	}
	return all.length > 1 ? all : [];
}
