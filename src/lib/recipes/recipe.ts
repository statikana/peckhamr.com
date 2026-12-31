/**
 * A recipe, and the Markdown file it's kept as in Cosmo's Recipes folder:
 *
 *   ---
 *   source: https://…        where it's from
 *   servings: 4              or "24 cookies"
 *   prep: 15 min
 *   cook: 1 h
 *   total: 1 h 15 min
 *   kept: 2026-12-31
 *   ---
 *
 *   ## Ingredients
 *
 *   ### For the sauce        only if there are parts
 *
 *   - 1 cup sugar            as the author wrote it: units and servings are only how it's shown
 *
 *   ## Steps
 *
 *   1. Mix.
 *
 *   ## Notes
 *
 * The file's name is the recipe's. It's read with a lot of patience, because it may be written by hand: other names for
 * the headings, any kind of list or none, and no properties at all.
 */
import { headingOf } from './ingredient.ts';
import { numberAt } from './numbers.ts';

/** Ingredients or steps that belong together, under a heading or without one. */
export interface Part {
	title: string;
	lines: string[];
}

export interface Recipe {
	title: string;
	/** Its address, or ''. */
	source: string;
	/** "4", "4 to 6", "24 cookies", or ''. */
	servings: string;
	/** "15 min", "1 h 10 min", or ''. */
	prep: string;
	cook: string;
	total: string;
	ingredients: Part[];
	steps: Part[];
	/** Ryan's own, in Markdown. */
	notes: string;
}

export interface KeptRecipe extends Recipe {
	/** The day it was kept, or ''. */
	kept: string;
	/** What stands above the ingredients in a file written by hand. */
	about: string;
}

export const emptyRecipe = (): KeptRecipe => ({ title: '', source: '', servings: '', prep: '', cook: '', total: '', kept: '', about: '', ingredients: [], steps: [], notes: '' });

export const isWeb = (address: string) => /^https?:\/\/[^\s"<>]+$/i.test(address);

const FRONT = /^---[ \t]*\n([\s\S]*?)\n?---[ \t]*(?:\n|$)/;
const PROPERTY: Record<string, keyof Pick<KeptRecipe, 'title' | 'source' | 'servings' | 'prep' | 'cook' | 'total' | 'kept'>> = {
	title: 'title', name: 'title', source: 'source', url: 'source', link: 'source', from: 'source', servings: 'servings', serves: 'servings', yield: 'servings', makes: 'servings',
	prep: 'prep', 'prep time': 'prep', cook: 'cook', 'cook time': 'cook', total: 'total', 'total time': 'total', time: 'total', kept: 'kept', date: 'kept', added: 'kept', created: 'kept'
};
const SECTION: [RegExp, 'ingredients' | 'steps' | 'notes'][] = [
	[/^(?:the )?ingredients?\b|^you(?:’|')?ll need\b|^what you need\b|^shopping list\b/i, 'ingredients'],
	[/^(?:the )?(?:steps?|directions?|instructions?|method|preparation|procedure|how to make)\b/i, 'steps'],
	[/^(?:my |cook(?:’|')?s |recipe )?(?:notes?|tips?|remarks?|comments?)\b/i, 'notes']
];
const sectionOf = (heading: string) => SECTION.find(([name]) => name.test(heading))?.[1] ?? null;

const plain = (value: string) => value.trim().replace(/^(["'])(.*)\1$/, '$2').replace(/\\"/g, '"');
const BULLET = /^\s*(?:[-*+•▢☐]|\d{1,3}[.)])\s+(?:\[[ xX]?\]\s+)?/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
/** Without its Markdown, because everything is shown as plain text. What's escaped waits as a private character meanwhile. */
const unmarked = (text: string) =>
	text
		.replace(/\\([\\`*_{}[\]()#+.!~<>-])/g, (_, c: string) => String.fromCharCode(0xe000 + c.charCodeAt(0)))
		.replace(/\[([^\]]+)\]\([^)\s]*\)/g, '$1')
		.replace(/(\*\*|__|\*|(?<![\p{L}\p{N}])_)(?=\S)(.+?)(?<=\S)\1(?![\p{L}\p{N}])/gu, '$2')
		.replace(/[\ue000-\ue07f]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xe000))
		.trim();
const add = (parts: Part[], line: string) => {
	if (!parts.length) parts.push({ title: '', lines: [] });
	parts[parts.length - 1].lines.push(line);
};

/** `name` is the file's, which is the recipe's name too. */
export function parseRecipe(source: string, name = ''): KeptRecipe {
	const text = source.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
	const recipe = emptyRecipe();
	const front = FRONT.exec(text);
	for (const line of front?.[1].split('\n') ?? []) {
		const [, key = '', value = ''] = /^([\w -]+):\s*(.*)$/.exec(line) ?? [];
		const property = PROPERTY[key.trim().toLowerCase().replaceAll('_', ' ')];
		if (property) recipe[property] ||= plain(value);
	}
	recipe.kept = /^\d{4}-\d{2}-\d{2}/.exec(recipe.kept)?.[0] ?? '';
	if (!isWeb(recipe.source)) recipe.source = '';

	const lines = (front ? text.slice(front[0].length) : text).split('\n');
	const sections = lines.some((l) => sectionOf(HEADING.exec(l)?.[2] ?? ''));
	// Without headings, the first list is what goes in and the numbered one, or the text after it, how it's made.
	let now: 'ingredients' | 'steps' | 'notes' | null = null;
	let level = 0;
	let gap = true;
	const about: string[] = [];
	const notes: string[] = [];
	for (const line of lines) {
		const heading = HEADING.exec(line);
		const named = heading && sectionOf(unmarked(heading[2]).replace(/:$/, ''));
		if (heading && named && (now !== 'notes' || heading[1].length <= level)) {
			[now, level, gap] = [named, heading[1].length, true];
			continue;
		}
		if (now === 'notes') {
			if (!heading || heading[1].length > level) {
				notes.push(line);
				continue;
			}
			// "## Storage" after the notes isn't a note.
			now = 'steps';
		}
		const words = unmarked(line.replace(BULLET, ''));
		if (heading) {
			const title = unmarked(heading[2]).replace(/:$/, '');
			if (now) recipe[now].push({ title, lines: [] });
			else if (heading[1].length === 1 && !recipe.title) recipe.title = title;
			else about.push(title);
			continue;
		}
		if (!words) {
			gap = true;
			continue;
		}
		if (!sections) {
			const numbered = /^\s*\d{1,3}[.)]\s/.test(line) && !/^\s*\d+[.)]\s*(?:cups?|g|ml|oz|tbsp|tsp)\b/.test(line);
			if (numbered || (now === 'ingredients' && !BULLET.test(line) && gap && words.length > 60)) now = 'steps';
			else if (!now && BULLET.test(line)) now = 'ingredients';
		}
		const list = BULLET.test(line);
		if (now === 'ingredients') {
			const title = !list || /:\s*$/.test(words) ? headingOf(line.replace(BULLET, '')) : null;
			if (title) recipe.ingredients.push({ title, lines: [] });
			else add(recipe.ingredients, words);
		} else if (now === 'steps') {
			const title = !list && /^\s*(?:\*\*|__).+(?:\*\*|__):?\s*$/.test(line) ? words.replace(/:$/, '') : null;
			const last = recipe.steps.at(-1)?.lines;
			if (title) recipe.steps.push({ title, lines: [] });
			// A step goes on until the next one starts.
			else if (!list && last?.length && (!gap || /^\s{2,}/.test(line))) last[last.length - 1] += ` ${words}`;
			else add(recipe.steps, words);
		} else about.push(words);
		gap = false;
	}
	recipe.notes = notes.join('\n').trim();
	recipe.about = about.join('\n');
	for (const key of ['ingredients', 'steps'] as const) recipe[key] = recipe[key].filter((p) => p.lines.length);
	recipe.title ||= name.replace(/\.(?:md|markdown)$/i, '');
	return recipe;
}

/** One line of a list: nothing in it may read as Markdown of its own. A single * is only a footnote's. */
const item = (text: string) => {
	const one = text.replace(/[\s\ue000-\ue07f]+/g, ' ').trim();
	const marks = /([*_`]).*\1|\\/.test(one) ? /[\\`*_]|\[(?=[^\]]*\]\()/g : /\[(?=[^\]]*\]\()/g;
	return one.replace(marks, '\\$&').replace(/^(?:[#>+*-]|\d{1,3}[.)])(?=\s)/, (m) => (m.length > 1 ? `${m.slice(0, -1)}\\${m.slice(-1)}` : `\\${m}`));
};
const value = (text: string) => {
	const one = text.replace(/\s+/g, ' ').trim();
	return /^[\p{L}\p{N}][^:#"'[\]{}]*$/u.test(one) || isWeb(one) ? one : JSON.stringify(one);
};
const partsOf = (parts: Part[], mark: (n: number) => string) =>
	parts.map((p) => `${p.title ? `### ${item(p.title)}\n\n` : ''}${p.lines.map((line, i) => `${mark(i + 1)} ${item(line)}`).join('\n')}`).join('\n\n');

/** The file's name, from the recipe's: what a disk can't have in it is left out. */
export const fileNameOf = (title: string) => `${title.replace(/[/\\:]+/g, ' - ').replace(/[\p{C}<>"|?*]/gu, '').replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 120).trim() || 'Recipe'}.md`;

export function formatRecipe(r: KeptRecipe): string {
	const title = r.title.replace(/\s+/g, ' ').trim();
	const properties = [
		// Only where the file's name can't say it.
		title && fileNameOf(title) !== `${title}.md` ? `title: ${value(title)}` : '',
		...(['source', 'servings', 'prep', 'cook', 'total', 'kept'] as const).map((key) => (r[key] ? `${key}: ${value(r[key])}` : ''))
	].filter(Boolean);
	return [
		...(properties.length ? [`---\n${properties.join('\n')}\n---`] : []),
		`## Ingredients\n\n${partsOf(r.ingredients, () => '-')}`,
		`## Steps\n\n${partsOf(r.steps, (n) => `${n}.`)}`,
		`## Notes${r.notes.trim() ? `\n\n${r.notes.trim()}` : ''}`
	].join('\n\n') + '\n';
}

/** Other notes in the file, and every other byte of it as it was. */
export function withNotes(source: string, notes: string): string {
	const lines = source.split('\n');
	const text = notes.trim();
	const at = lines.findIndex((l) => sectionOf(HEADING.exec(l.replace(/\r$/, ''))?.[2] ?? '') === 'notes');
	if (at < 0) return text ? `${source.trimEnd()}\n\n## Notes\n\n${text}\n` : source;
	const level = HEADING.exec(lines[at])![1].length;
	const next = lines.findIndex((l, i) => i > at && (HEADING.exec(l)?.[1].length ?? 9) <= level);
	const rest = next < 0 ? [] : ['', ...lines.slice(next)];
	return [...lines.slice(0, at + 1), ...(text ? ['', text] : []), ...(rest.length ? rest : [''])].join('\n');
}

/** How many it's for, as a number to count from: "4 to 6" is 4, "24 cookies" is 24 of them. Null when it doesn't say. */
export function servingsOf(said: string): { n: number; what: string } | null {
	const text = said.trim().replace(/^(?:(?:makes|serves|yields?|servings?|for|about|approx(?:imately|\.)?|around)\b[\s:]*)+/i, '');
	const n = numberAt(text, 0);
	if (!n || !(n.value > 0) || n.value > 999) return null;
	const what = text
		.slice(n.end)
		.replace(/^\s*(?:-|–|to|or)\s*[\d.,½]+/, '')
		.replace(/\([^)]*\)/g, ' ')
		.replace(/[.,;(].*$/, '')
		.replace(/\s+/g, ' ')
		.trim();
	if (!what && /^\s*(?:makes|yields?)\b/i.test(said)) return { n: n.value, what: 'pieces' };
	return { n: n.value, what: /^(?:servings?|people|persons?|portions?|serves?)?$/i.test(what) ? '' : what.slice(0, 40) };
}

const TRACKING = /^(?:utm_.*|fbclid|gclid|gbraid|wbraid|msclkid|igshid|mc_[ce]id|ref|smid|_ga|srsltid)$/i;

/** An address without what only says where the click came from. Null if it isn't one. */
export function plainAddress(address: string): string | null {
	const text = address.trim();
	const full = /^https?:\/\//i.test(text) ? text : /^[\w-]+(?:\.[\w-]+)+(?:\/\S*)?$/.test(text) ? `https://${text}` : '';
	if (!isWeb(full) || !URL.canParse(full)) return null;
	const url = new URL(full);
	for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key)) url.searchParams.delete(key);
	url.hash = '';
	return url.href;
}

/** The same for two links to one page. */
export function addressKey(address: string): string {
	const plain = plainAddress(address);
	return plain ? plain.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/(?=\?|$)/, '').toLowerCase() : '';
}
