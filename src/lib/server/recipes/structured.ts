/**
 * The recipe a page carries for search engines: schema.org's Recipe, as JSON-LD in a script or as microdata in its tags.
 * Nearly every recipe site has it, because Google shows it. How well it's made differs, so everything here takes what it
 * gets: one text or a list, sections or none, HTML in the texts, JSON with a comma too many.
 */
import { headingOf } from '../../recipes/ingredient.ts';
import { emptyRecipe, type Part, type Recipe } from '../../recipes/recipe.ts';
import { attr, pageLines, plainText, type Line, type Token } from './html.ts';

/** More than any recipe has. A page can be made to have a million. */
const MOST = { ingredients: 200, steps: 100, line: 2000, title: 200 };

type Thing = Record<string, unknown>;
const isThing = (x: unknown): x is Thing => typeof x === 'object' && x !== null && !Array.isArray(x);
const listOf = (x: unknown): unknown[] => (Array.isArray(x) ? x : x === undefined || x === null ? [] : [x]);
const typesOf = (x: Thing) => listOf(x['@type']).map((t) => String(t).replace(/^.*[/#:]/, '').toLowerCase());

/** The first text in it. */
function words(x: unknown): string {
	if (typeof x === 'string') return plainText(x.slice(0, 200_000));
	if (typeof x === 'number') return String(x);
	if (Array.isArray(x)) return x.map(words).find(Boolean) ?? '';
	return isThing(x) ? words(x['@value'] ?? x.text ?? x.name ?? '') : '';
}

/** JSON as sites make it: comments around it, line breaks and quotes in the texts, a comma too many. */
export function looseJson(source: string): unknown {
	const text = source
		.trim()
		.replace(/;$/, '')
		.replace(/^(?:<!--|\/\*\s*<!\[CDATA\[\s*\*\/|\/\/\s*<!\[CDATA\[|<!\[CDATA\[)\s*/, '')
		.replace(/\s*(?:-->|\/\*\s*\]\]>\s*\*\/|\/\/\s*\]\]>|\]\]>)$/, '')
		.replace(/;$/, '');
	try {
		return JSON.parse(text);
	} catch {}
	try {
		return JSON.parse(repaired(/^[[{\s]*&quot;/.test(text) ? text.replaceAll('&quot;', '"') : text));
	} catch {
		return undefined;
	}
}

function repaired(text: string): string {
	const out: string[] = [];
	let inside = false;
	const nextAt = (i: number) => {
		while (i < text.length && /\s/.test(text[i])) i++;
		return i;
	};
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (!inside) {
			if (c === ',' && /[}\]]/.test(text[nextAt(i + 1)] ?? '')) continue;
			if (c === '"') inside = true;
			out.push(c);
		} else if (c === '\\') {
			const next = text[++i] ?? '';
			out.push(/["\\/bfnrtu]/.test(next) ? c + next : next);
		} else if (c === '"') {
			// It only ends the text if what comes next can follow one.
			const next = nextAt(i + 1);
			const ends = next >= text.length || /[}\]:]/.test(text[next]) || (text[next] === ',' && /["{[\d}\]tfn-]/.test(text[nextAt(next + 1)] ?? '"'));
			if (ends) inside = false;
			out.push(ends ? c : '\\"');
		} else out.push(c < ' ' ? (c === '\n' ? '\\n' : ' ') : c);
	}
	return out.join('');
}

/** Everything in it that's a recipe, however deep. */
function recipesIn(data: unknown): Thing[] {
	const found: Thing[] = [];
	const left = [data];
	for (let n = 0; left.length && n < 200_000; n++) {
		const x = left.pop();
		if (isThing(x) && typesOf(x).includes('recipe')) found.push(x);
		if (typeof x === 'object' && x !== null) left.push(...Object.values(x).slice(0, 5000).filter((v) => typeof v === 'object').reverse());
	}
	return found;
}

/** Minutes, from "PT1H30M", "P0DT0H20M0.000S" or "1 hour 30 mins". */
export function minutesOf(said: string): number | null {
	const iso = /^P(?:([\d.]+)Y)?(?:([\d.]+)M)?(?:([\d.]+)W)?(?:([\d.]+)D)?(?:T(?:([\d.]+)H)?(?:([\d.]+)M)?(?:([\d.]+)S)?)?$/i.exec(said.trim());
	if (iso) {
		const [, , , weeks, days, hours, minutes, seconds] = iso.map((n) => Number(n ?? 0));
		return Math.round((((weeks * 7 + days) * 24 + hours) * 60 + minutes) + seconds / 60);
	}
	let sum = 0;
	const rest = said.toLowerCase().replace(/(\d+(?:\.\d+)?)\s*(days?|d|hours?|hrs?|h|minutes?|mins?|m)\b\.?/g, (_, n: string, unit: string) => {
		sum += Number(n) * (unit[0] === 'd' ? 1440 : unit[0] === 'h' ? 60 : 1);
		return '';
	});
	return sum && !/[a-z\d]/.test(rest.replace(/\band\b/g, '')) ? Math.round(sum) : null;
}

export function timeOf(minutes: number): string {
	const [days, hours, left] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60];
	return [days && `${days} ${days > 1 ? 'days' : 'day'}`, hours && `${hours} h`, left && `${left} min`].filter(Boolean).join(' ');
}
function time(x: unknown): string {
	const said = words(x).split('\n')[0].trim();
	const minutes = minutesOf(said);
	return minutes === null ? (/\d/.test(said) && !/^P/.test(said) ? said.slice(0, 40) : '') : timeOf(minutes);
}

/** "4", or "48 (4 dozen cookies)" where it says it in two ways. */
function yieldOf(x: unknown): string {
	const all = listOf(x)
		.map((y) => (isThing(y) && y.value !== undefined ? `${words(y.value)} ${words(y.unitText ?? '')}`.trim() : words(y).replace(/\s+/g, ' ')))
		.map((y) => y.replace(/\(s\)/g, 's').slice(0, 100))
		.filter((y) => /[\p{L}\d]/u.test(y) && !/\bper\b/i.test(y));
	const people = all.find((y) => /^(?:serves\s*)?\d+(?:\s*servings?)?$/i.test(y));
	const more = all.filter((y) => y !== people).sort((a, b) => b.length - a.length)[0];
	if (!people || !more) return people?.replace(/\D/g, '') || more || '';
	const n = people.replace(/\D/g, '');
	return new RegExp(`^${n}\\s*(?:servings?|people)?$`, 'i').test(more) ? n : /^\d+\s*[-–]\s*\d+$/.test(more) ? more : `${n} (${more})`;
}

/** A line of ingredients as it's meant. WordPress plugins put brackets around brackets, and one site its prices. */
export const cleanLine = (text: string) =>
	text
		.replace(/^[\p{Extended_Pictographic}\ufe0f\s]+/u, '')
		.replace(/\s*[,;]?\s*\$\d+\.\d\d\*{0,2}/g, '')
		.replace(/^(.*?)\s*\(\s*\((.*)\)\s*\)$/, '$1 ($2)')
		.replace(/^(.*?)\s*\(\s*,\s*(.*)\)$/, '$1, $2')
		.replace(/\(\s*\)/g, '')
		.replace(/\(\s+/g, '(')
		.replace(/\s+([,;.)])(?=\s|$)/g, '$1')
		.replace(/\s+/g, ' ')
		.trim();

function ingredientsOf(x: unknown): Part[] {
	const parts: Part[] = [{ title: '', lines: [] }];
	for (const entry of listOf(x).flat(3).slice(0, 1000)) {
		const said = isThing(entry) && entry.name && (entry.amount ?? entry.value) ? `${words(entry.amount ?? entry.value)} ${words(entry.unitText ?? '')} ${words(entry.name)}` : words(entry);
		for (const line of said.split('\n').map(cleanLine)) {
			const heading = headingOf(line);
			if (heading) parts.push({ title: heading, lines: [] });
			else if (/[\p{L}\d]/u.test(line)) parts[parts.length - 1].lines.push(line.slice(0, MOST.line));
		}
	}
	return parts;
}

const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}½¼¾⅓⅔⅛]+/gu, '');
const NUMBERED = /^\s*(?:step\s*)?\d{1,2}\s*[.):-]\s+/i;

/** What one text says to do, step by step. */
export function stepsIn(text: string): string[] {
	let lines = text.split('\n');
	if (lines.length === 1) {
		// "1. Mix. 2. Bake."
		const parts = text.split(/\s+(?=(?:step\s*)?\d{1,2}[.)]\s+\p{Lu})/iu);
		if (parts.length > 1 && parts.every((p) => NUMBERED.test(p))) lines = parts;
		// One long paragraph can't be followed with a pan in hand, so it's cut between sentences.
		else if (text.length > 400) lines = text.split(/(?<=[a-z)°]{2}[.!])\s+(?=\p{Lu})/u).reduce<string[]>((all, s) => (all.length && all[all.length - 1].length < 60 ? [...all.slice(0, -1), `${all.at(-1)} ${s}`] : [...all, s]), []);
	}
	return lines.map((l) => l.replace(NUMBERED, '').trim()).filter((l) => /\p{L}/u.test(l) && !/^(?:step\s*)?\d*[.:]?$/i.test(l));
}

/** What sites put between the steps: "Print this recipe", "More of our best cookies →". */
const JUNK = /^(?:print (?:this )?recipe|advertisement|watch (?:the|how)|save recipe|sign up|subscribe|photo(?:graph)? by|share this)\b/i;
const cleanStep = (line: string) => line.replace(/(?:^|(?<=[.!?)])\s+)[^.!?]*→\s*$/, '').replace(/\s*Editor[’']s note:.*$/i, '').replace(/\s+([,.;])(?=\s|$)/g, '$1').trim();

function stepsOf(x: unknown): Part[] {
	const parts: Part[] = [{ title: '', lines: [] }];
	const tips: string[] = [];
	const add = (said: string) => {
		const line = cleanStep(said.slice(0, MOST.line));
		if (line && !JUNK.test(line)) parts[parts.length - 1].lines.push(line);
	};
	const read = (entries: unknown[], depth: number) => {
		for (const entry of entries.slice(0, 500)) {
			if (Array.isArray(entry)) {
				if (depth < 5) read(entry, depth + 1);
				continue;
			}
			if (!isThing(entry)) {
				const said = words(entry);
				for (const line of entries.length > 1 ? stepsIn(said.replace(/\n/g, ' ').slice(0, 400)).length > 1 ? stepsIn(said) : [said.replace(/\n/g, ' ')] : stepsIn(said)) add(line.replace(NUMBERED, ''));
				continue;
			}
			const inner = entry.itemListElement ?? entry.item ?? (entry.steps || undefined);
			const types = typesOf(entry);
			const name = words(entry.name).replace(/\n/g, ' ').replace(/^step\s*\d+\s*[.:-]?\s*/i, '');
			if (inner && depth < 5) {
				// A step may be a list of directions, and then it's still one step.
				if (types.includes('howtostep')) add(listOf(inner).map(words).join(' ').replace(/\n/g, ' '));
				else {
					if (types.includes('howtosection') && name) parts.push({ title: name.replace(/:$/, '').slice(0, MOST.title), lines: [] });
					read(listOf(inner), depth + 1);
				}
				continue;
			}
			const text = words(entry.text ?? entry.description).replace(/\n/g, entries.length > 1 ? ' ' : '\n');
			if (types.includes('howtotip')) {
				if (text || name) tips.push((text || name).replace(/\n/g, ' '));
				continue;
			}
			// The name is a title, or only the beginning of the text once more.
			const again = !name || !text || letters(text).startsWith(letters(name.replace(/(?:…|\.\.\.)$/, '')));
			if (!text || !again) add(text ? `${name}${/[.:!?]$/.test(name) ? '' : ':'} ${text.replace(/\n/g, ' ')}` : name);
			else for (const line of entries.length > 1 ? [text.replace(NUMBERED, '')] : stepsIn(text)) add(line);
		}
	};
	read(listOf(x), 0);
	if (tips.length) parts.push({ title: 'Tips', lines: tips });
	return parts;
}

/** With at most so many lines in all, and no empty parts. */
function trimmed(parts: Part[], most: number): Part[] {
	let left = most;
	return parts.map((p) => {
		const lines = p.lines.filter((l) => l.trim()).slice(0, left);
		left -= lines.length;
		return { ...p, lines };
	}).filter((p) => p.lines.length);
}

function recipeFrom(x: Thing): Recipe {
	const title = words(x.name).split('\n')[0].slice(0, MOST.title).trim();
	return {
		...emptyRecipe(),
		title: title.replace(/(?<=\S \S.*)\s+recipe$/i, ''),
		servings: yieldOf(x.recipeYield ?? x.yield),
		prep: time(x.prepTime),
		cook: time(x.cookTime),
		total: time(x.totalTime),
		ingredients: trimmed(ingredientsOf(x.recipeIngredient ?? x.ingredients), MOST.ingredients),
		steps: trimmed(stepsOf(x.recipeInstructions), MOST.steps)
	};
}

export const linesIn = (parts: Part[]) => parts.reduce((sum, p) => sum + p.lines.length, 0);
export const isWhole = (r: Recipe) => linesIn(r.ingredients) > 0 && linesIn(r.steps) > 0;
/** Of several on a page the fullest is the page's own, the others are what else to read. */
const best = (all: Recipe[]) =>
	all.filter((r) => linesIn(r.ingredients) || linesIn(r.steps)).sort((a, b) => Number(isWhole(b)) - Number(isWhole(a)) || linesIn(b.ingredients) + linesIn(b.steps) - linesIn(a.ingredients) - linesIn(a.steps))[0] ?? null;

const PROPERTIES = new Set(['name', 'recipeyield', 'yield', 'preptime', 'cooktime', 'totaltime', 'recipeingredient', 'ingredients', 'recipeinstructions']);
const CAMEL: Record<string, string> = { recipeyield: 'recipeYield', preptime: 'prepTime', cooktime: 'cookTime', totaltime: 'totalTime', recipeingredient: 'recipeIngredient', recipeinstructions: 'recipeInstructions' };

/** Microdata: the same properties, on the tags of the page itself. */
function fromTags(all: Token[]): Recipe[] {
	const found: Thing[] = [];
	interface Open { name: string; scope: Thing | null; prop: string; from: number }
	const open: Open[] = [];
	// The recipe a tag belongs to. Something else inside it, like its author, has names of its own.
	const scopeOf = () => open.findLast((o) => o.scope !== null)?.scope ?? null;
	const put = (scope: Thing, prop: string, value: string) => {
		if (value.trim()) (scope[CAMEL[prop] ?? prop] ??= [] as string[]) && (scope[CAMEL[prop] ?? prop] as string[]).push(value);
	};
	const close = (o: Open, to: number) => {
		if (!o.prop) return;
		const outer = scopeOf();
		if (outer && typesOf(outer).includes('recipe')) put(outer, o.prop, pageLines(all.slice(o.from, to), true).map((l) => l.text).join('\n'));
	};
	for (let i = 0; i < all.length && found.length < 50; i++) {
		const t = all[i];
		if (t.type === 'open') {
			// A list item ends where the next one starts, closed or not.
			if (t.name === 'li' && open.at(-1)?.name === 'li') close(open.pop()!, i);
			const props = (attr(t.attrs, 'itemprop') ?? '').toLowerCase().split(/\s+/).filter((p) => PROPERTIES.has(p));
			const given = props.length ? (attr(t.attrs, 'content') ?? attr(t.attrs, 'datetime')) : null;
			const scope = attr(t.attrs, 'itemscope') === null ? null : { '@type': attr(t.attrs, 'itemtype') ?? '' };
			const outer = given ? scopeOf() : null;
			if (given && outer && typesOf(outer).includes('recipe')) put(outer, props[0], given);
			if (scope && typesOf(scope).includes('recipe')) found.push(scope);
			if (!t.empty && open.length < 100) open.push({ name: t.name, scope, prop: given ? '' : (props[0] ?? ''), from: i + 1 });
		} else if (t.type === 'close') {
			const at = open.findLastIndex((o) => o.name === t.name);
			while (at >= 0 && open.length > at) close(open.pop()!, i);
		}
	}
	return found.map(recipeFrom);
}

/** The same line, though one may have a remark more than the other. */
const sameLine = (a: string, b: string) => a === b || (Math.min(a.length, b.length) > 7 && (a.startsWith(b) || b.startsWith(a) || a.endsWith(b) || b.endsWith(a)));

/** A heading among the ingredients, by how it stands on the page. */
function titleOf(line: Line | undefined): string {
	const said = line?.text.replace(/:$/, '').trim() ?? '';
	const is = line && (line.head || line.text.endsWith(':')) && said.length < 60 && /^\p{L}/u.test(said);
	return is && !/^(?:ingredients?|deselect|you will need|metric|us)\b/i.test(said) ? said : '';
}

/**
 * The headings between the ingredients. The data for search engines has one flat list, but on the page "For the crust"
 * stands above what's for the crust, and there's butter in both.
 */
export function withHeadings(parts: Part[], page: Line[]): Part[] {
	const lines = parts.flatMap((p) => p.lines);
	if (parts.length !== 1 || lines.length < 3) return parts;
	const wanted = lines.map(letters);
	const shown = page.map((l) => letters(l.text));
	for (let start = shown.indexOf(wanted[0]), tries = 0; start >= 0 && tries < 20; start = shown.indexOf(wanted[0], start + 1), tries++) {
		const first = titleOf(page[start - 1]);
		const heads = first ? [{ title: first, from: 0 }] : [];
		let [at, missed] = [start, 0];
		for (let next = 1; next < wanted.length; next++) {
			let i = at + 1;
			while (i < at + 6 + missed && !sameLine(shown[i] ?? '', wanted[next])) i++;
			if (i === at + 6 + missed) {
				missed++;
				continue;
			}
			const title = i > at + 1 ? titleOf(page[i - 1]) : '';
			if (title) heads.push({ title, from: next });
			at = i;
		}
		// Nearly all of them stand there in this order, or it's another list.
		if (missed > lines.length / 6) continue;
		if (!heads.some((h) => h.from > 0)) return parts;
		const cuts = heads[0].from === 0 ? heads : [{ title: '', from: 0 }, ...heads];
		return cuts.map((c, i) => ({ title: c.title, lines: lines.slice(c.from, cuts[i + 1]?.from) }));
	}
	return parts;
}

/** The page's recipe, if it carries one. It may lack its steps: isWhole says. */
export function structured(all: Token[]): Recipe | null {
	const scripts = all.flatMap((t) => (t.type === 'raw' && t.name === 'script' && /ld\+json/i.test(attr(t.attrs, 'type') ?? '') ? [looseJson(t.text)] : []));
	const data = best(scripts.flatMap(recipesIn).slice(0, 50).map(recipeFrom));
	if (data && isWhole(data)) return { ...data, ingredients: withHeadings(data.ingredients, pageLines(all)) };
	const tags = best(fromTags(all));
	return tags && (isWhole(tags) || !data) ? tags : data;
}
