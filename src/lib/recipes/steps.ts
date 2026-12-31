/**
 * What a step says and needs: the amounts in its text, which change along with the recipe, and the ingredients it names,
 * so their amounts can stand under it.
 *
 * Both only where it's certain. An amount changes only when it's of an ingredient ("add 1 cup of the milk"), not in
 * "divide into 8" or "½ cup at a time". An ingredient's amount only stands under the first step that names it, and not at
 * all if the recipe splits it up.
 */
import { amountAt, type Amount, type Ingredient } from './ingredient.ts';
import { showAmount, words, type Piece, type View } from './measure.ts';
import { nameOf, plainWords } from './weights.ts';

export interface Step {
	parts: (string | { amount: Amount; item: string })[];
	/** The ingredients it names, by their place in the list. */
	uses: number[];
}

/** Says how it is, not what it is. */
const NOISE = new Set(
	`large medium small extra jumbo fresh freshly dried ground whole boneless skinless skin bone chopped diced sliced minced grated shredded crushed crumbled cubed melted softened
	cold warm hot room temperature cooked uncooked frozen canned kosher fine coarse sea table unsalted salted sweet sweetened unsweetened all purpose plain good quality ripe lean organic
	packed light dark lightly beaten toasted roasted raw peeled pitted optional finely roughly thinly store bought homemade low sodium reduced fat free full cut old fashioned pure additional virgin about sharp mild`.split(/\s+/)
);
/** "Parmesan cheese" is also just Parmesan, and "chicken thighs" chicken. */
const HEADS = new Set('cheese thigh breast fillet drumstick leaf clove stalk sprig floret noodle pasta steak meat bean onion pepper mushroom tomato potato chip'.split(' '));
/** On their own these say too little, or are something you do. */
const VAGUE = new Set('powder extract sauce paste seasoning mix juice zest half white yolk seed flake cream chip bean stock mixture dough batter piece can top garnish leaf clove dressing filling glaze water ice'.split(' '));
/** After an ingredient, these make it something else: "flour mixture", "egg whites", "lemon juice". */
const OTHER = new Set('mixture mix batter dough sauce broth stock juice zest oil powder paste cream butter sugar flour vinegar milk white yolk syrup seed side filling glaze marinade rub shell skin bone fat drippings crust topping layer flake extract wash'.split(' '));
/** "Butter the pan", "flour a surface", "salt the water": something you do. */
const DOING = /^(?:butter|flour|salt|oil|sugar|pepper|cream|water|grease|line|season|dust)$/;
const DONE_TO = /^\s+(?:a|an|the|your|two|both|each|and\s+(?:lightly\s+)?(?:flour|line|sugar|dust|season|pepper)\s+(?:a|an|the|your|two|both))\s/i;
const SOME = /\b(?:half|quarter|third|some|most|part|remaining|rest|reserved|more|another|additional|extra|last|little|bit|few|leftover|each|other)\s+(?:of\s+)?(?:the\s+)?(?:\p{L}+\s+)?$/iu;
const LEFT = /\b(?:remaining|rest\s+of(?:\s+the)?|other\s+half(?:\s+of(?:\s+the)?)?|reserved)\s+(?:\p{L}+\s+)?$/iu;
/** One of these is only used once, or the recipe would have said how it's split. Of salt it's never sure. */
const SEASONING = /^(?:salt|pepper|oil)$/;
const SPLIT = /\bdivided\b|\bto taste\b|\bas needed\b|\bplus more\b.*\bto\b/i;

interface Word { text: string; at: number; end: number }
const wordsOf = (text: string): Word[] => [...text.matchAll(/[\p{L}\p{N}%]+(?:['’]\p{L}+)*/gu)].map((m) => ({ text: plainWords(m[0]).join(''), at: m.index, end: m.index + m[0].length }));

/** What an ingredient may be called in the steps, the fullest name first: "unsalted butter", "butter". */
function callings(line: Ingredient): string[] {
	const names: string[] = [];
	for (const one of nameOf(line.item).split(/\s+(?:or|and|and\/or)\s+/i)) {
		const full = plainWords(one);
		const thing = full.filter((w) => !NOISE.has(w));
		for (const words of [full, thing]) words.forEach((_, i) => names.push(words.slice(i).join(' ')));
		if (thing.length > 1 && HEADS.has(thing[thing.length - 1])) names.push(thing.slice(0, -1).join(' '));
	}
	return [...new Set(names)].filter((w) => w.length > 2 && !VAGUE.has(w) && !NOISE.has(w));
}

/** `partOf` gives the heading an ingredient stands under, for a recipe that has butter in the crust and in the filling. */
export function readSteps(steps: { title: string; text: string }[], ingredients: Ingredient[], partOf: (i: number) => string = () => ''): Step[] {
	const names = ingredients.map(callings);
	const owners = new Map<string, number[]>();
	names.forEach((all, i) => all.forEach((name) => owners.set(name, [...(owners.get(name) ?? []), i])));
	const longest = Math.max(1, ...[...owners.keys()].map((n) => n.split(' ').length));

	const owner = (name: string, said: string, title: string): number | null => {
		const all = owners.get(name)!;
		if (all.length === 1) return all[0];
		const under = plainWords(title).filter((w) => w.length > 3);
		const near = all.filter((i) => plainWords(partOf(i)).some((w) => under.includes(w)));
		if (near.length === 1) return near[0];
		// "Sugar" next to brown sugar is the plain one, but "sugars" are both.
		const exact = all.filter((i) => names[i][0] === name);
		return exact.length === 1 && !/s$/i.test(said) ? exact[0] : null;
	};

	const seen = new Map<number, number>();
	const split = new Set(ingredients.flatMap((line, i) => (SPLIT.test(line.raw) || line.main < 0 ? [i] : [])));
	const found = steps.map(({ title, text }) => {
		const tokens = wordsOf(text);
		const uses: number[] = [];
		const named: Word[] = [];
		for (let i = 0; i < tokens.length; i++) {
			for (let n = Math.min(longest, tokens.length - i); n > 0; n--) {
				const some = tokens.slice(i, i + n);
				const name = some.map((w) => w.text).join(' ');
				if (!owners.has(name) || some.some((w, k) => k > 0 && !/^[\s-]+$/.test(text.slice(some[k - 1].end, w.at)))) continue;
				const last = some[n - 1];
				const [before, behind] = [text.slice(0, tokens[i].at), text.slice(last.end)];
				named.push({ text: name, at: tokens[i].at, end: last.end });
				i += n - 1;
				const next = tokens[i + 1];
				if ((next && OTHER.has(next.text) && /^[\s-]+$/.test(text.slice(last.end, next.at))) || (DOING.test(name) && DONE_TO.test(`${behind} `))) break;
				const which = owner(name, text.slice(last.at, last.end), title);
				if (which === null) break;
				seen.set(which, (seen.get(which) ?? 0) + 1);
				if (LEFT.test(before)) split.add(which);
				if (seen.get(which) === 1 && !SOME.test(before)) uses.push(which);
				break;
			}
		}
		return { text, uses, named };
	});
	const read = found.map(({ text, uses, named }) => ({
		uses,
		// Where the step says how much itself, it isn't all of it, or it needn't be said again.
		parts: amountsIn(text, named, (item) => names.forEach((all, i) => all.includes(item) && split.add(i)))
	}));
	const sure = (i: number) => !split.has(i) && !(seen.get(i)! > 1 && names[i].some((n) => SEASONING.test(n)));
	return read.map((step) => ({ ...step, uses: step.uses.filter(sure) }));
}

const NOT_THIS = /\b(?:each|every|per|into|by|about\s+every|least|leaving|within|reads?|reaches|registers)\s*$/i;
const PORTION = /^\s*(?:at\s+a\s+time|each|apiece|per\b|apart|portions?|pieces?|balls?|rounds?|patties|scoops?|measuring|measure|cups?\b|capacity|batter|dough|mixture|of\s+(?:the\s+)?(?:\p{L}+\s+)?(?:batter|dough|mixture|filling|pasta\s+water|cooking\s+water))/iu;

/** The amounts of an ingredient or of water in a step, and the text around them. */
function amountsIn(text: string, named: Word[], says: (item: string) => void): Step['parts'] {
	const parts: Step['parts'] = [];
	let done = 0;
	for (let i = 0; i < text.length; i++) {
		if ((i && /[\p{L}\p{N}.,/⁄]/u.test(text[i - 1])) || !/[\p{N}\p{L}.]/u.test(text[i])) continue;
		const found = amountAt(text, i, true);
		if (!found?.amount.ways[0].unit) continue;
		const { amount, end } = found;
		// What it's of has to follow at once, "1 cup of the reserved milk", or stand right before it: "the butter (½ cup)".
		const behind = text.slice(end);
		const isOf = (w: Word) => {
			const between = text.slice(end, w.at);
			if (w.at >= end) return /^\s*(?:of\s+)?(?:\p{L}+[\s-]+){0,3}$/u.test(between) && !/\b(?:to|in|into|with|and|over|on|from|at|a)\s/i.test(between);
			return w.end < i && /^\s*\((?:about\s+)?$/i.test(text.slice(w.end, i));
		};
		const item = named.find(isOf);
		const water = /^\s*(?:of\s+)?(?:(?:the|cold|warm|hot|boiling|ice|lukewarm|more)\s+)*water\b/i.test(behind);
		i = end - 1;
		if ((!item && !water) || NOT_THIS.test(text.slice(0, i)) || PORTION.test(behind)) continue;
		if (item) says(item.text);
		const from = end - amount.around.reduce((sum, s, k) => sum + s.length + (amount.ways[k]?.text.length ?? 0), 0);
		if (from > done) parts.push(text.slice(done, from));
		parts.push({ amount, item: item?.text ?? 'water' });
		done = end;
	}
	if (done < text.length) parts.push(text.slice(done));
	return parts;
}

export const showStep = (step: Step, view: View): Piece[] =>
	step.parts.map((p) => (typeof p === 'string' ? { text: words(p, view.units) } : { text: showAmount(p.amount, p.item, view), is: 'amount' }));
