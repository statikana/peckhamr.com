/**
 * Gets a recipe from a link or from pasted text. In this order: what the page carries for search engines, its text by the
 * headings, its text by the rig's model. A site that turns the rig away, or has nothing: the Internet Archive's copy.
 *
 * A reading belongs to nobody's request. It goes on when the phone locks, two tabs share one, and whoever asks again soon
 * gets the same answer.
 */
import { plainAddress } from '../../recipes/recipe.ts';
import type { News, Reading, Stage } from '../../recipes/reading.ts';
import { sha256Hex } from '../platform/crypto.ts';
import { ModelAway } from '../platform/model.ts';
import { fetchOutside, OutsideError, type OutsidePage } from '../platform/outside.ts';
import { byHeadings, byModel } from './fromText.ts';
import { pageLines, plainText, tokens, type Line } from './html.ts';
import { isWhole, structured } from './structured.ts';

/** Its message is fit to show. `paste`: pasting the page's text may still work. */
export class NoRecipe extends Error {
	readonly paste: boolean;
	constructor(message: string, paste = true) {
		super(message);
		this.name = 'NoRecipe';
		this.paste = paste;
	}
}

type Tell = (stage: Stage) => void;
export interface Ways {
	fetchPage?: typeof fetchOutside;
	model?: typeof byModel;
}

/** In a text: by its headings if they leave no doubt, else with the model, and by its headings again if that's away. */
async function inText(lines: Line[], title: string, tell: Tell, model: typeof byModel): Promise<Reading | null> {
	const found = byHeadings(lines, title);
	if (found?.sure) return { recipe: found.recipe, by: 'text' };
	if (lines.reduce((n, l) => n + l.text.length, 0) < 60) return null;
	tell('model');
	try {
		const read = await model(lines, title, { signal: AbortSignal.timeout(240_000) });
		return read && { recipe: read.recipe, by: 'model' };
	} catch (err) {
		if (found) return { recipe: found.recipe, by: 'text' };
		if (err instanceof ModelAway) throw err;
		console.error('[recipes] the model:', err);
		throw new NoRecipe('The rig’s AI didn’t get through the text. Try it once more, or paste only the recipe.');
	}
}

function titleOf(html: string): string {
	const from = html.search(/<title[\s>]/i);
	const title = from < 0 ? '' : plainText(html.slice(from, from + 1000).replace(/^<title[^>]*>/i, '').split(/<\/title/i)[0]);
	return title.replace(/\s+[|–—-]\s+[^|–—-]*$/, '').replace(/\s+recipe$/i, '').slice(0, 200) || 'Recipe';
}

async function inPage(page: OutsidePage, tell: Tell, model: typeof byModel): Promise<Reading | null> {
	const all = [...tokens(page.text)];
	const data = structured(all);
	if (data && isWhole(data)) return { recipe: data, by: 'data' };
	// A list without steps is better than nothing, and the page says what's missing.
	const half: Reading | null = data && (data.ingredients.length || data.steps.length) ? { recipe: data, by: 'data' } : null;
	try {
		return (await inText(pageLines(all), data?.title || titleOf(page.text), tell, model)) ?? half;
	} catch (err) {
		if (half) return half;
		throw err;
	}
}

/** The newest copy the Internet Archive has. */
async function archived(url: string, fetchPage: typeof fetchOutside): Promise<{ page: OutsidePage; day: string } | null> {
	try {
		const said = JSON.parse((await fetchPage(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`, { json: true })).text) as { archived_snapshots?: { closest?: { timestamp?: string } } };
		const stamp = said.archived_snapshots?.closest?.timestamp;
		if (!stamp || !/^\d{8,14}$/.test(stamp)) return null;
		// id_ is the page as it was, without the archive's own bar and links.
		return { page: await fetchPage(`https://web.archive.org/web/${stamp}id_/${url}`), day: `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}` };
	} catch {
		return null;
	}
}

async function fromLink(url: string, tell: Tell, { fetchPage = fetchOutside, model = byModel }: Ways): Promise<Reading> {
	let why = 'There’s no recipe on that page.';
	let away: ModelAway | null = null;
	const attempt = async (page: OutsidePage) => {
		try {
			return await inPage(page, tell, model);
		} catch (err) {
			if (!(err instanceof ModelAway)) throw err;
			away = err;
			return null;
		}
	};
	let looked = false;
	const sourced = (r: Reading): Reading => ({ ...r, recipe: { ...r.recipe, source: url } });
	tell('page');
	try {
		const page = await fetchPage(url);
		const found = await attempt(page);
		if (found) return sourced(found);
		looked = pageLines(tokens(page.text)).reduce((n, l) => n + l.text.length, 0) > 1000;
	} catch (err) {
		if (!(err instanceof OutsideError)) throw err;
		if (err.why === 'address' || err.why === 'type') throw new NoRecipe(err.message, err.why === 'type');
		why = err.message;
	}
	// A page with enough to read and no recipe in it hasn't got one in its copy either.
	if (!away && !looked) {
		tell('archive');
		const copy = await archived(url, fetchPage);
		const found = copy && (await attempt(copy.page));
		if (found) return { ...sourced(found), copy: copy.day };
	}
	if (away) throw new NoRecipe(`The page has no recipe data, and its text needs the AI. ${(away as ModelAway).message}`);
	throw new NoRecipe(why);
}

async function fromPaste(text: string, tell: Tell, { model = byModel }: Ways): Promise<Reading> {
	const lines = text.split(/\r?\n/).map((l) => ({ text: l.replace(/\s+/g, ' ').trim(), head: false })).filter((l) => l.text);
	const first = lines.find((l) => l.text.length < 100 && !/^ingredients?\b/i.test(l.text))?.text ?? '';
	const found = await inText(lines, first || 'Recipe', tell, model);
	if (!found) throw new NoRecipe('There’s no recipe in that text.');
	return found;
}

interface Shared {
	stage: Stage;
	done: Promise<Reading>;
	told: Set<Tell>;
	at: number;
}
const KEEP_MS = 60 * 60_000;
const shared = new Map<string, Shared>();

function start(key: string, how: (tell: Tell) => Promise<Reading>): Shared {
	for (const [k, s] of shared) if (Date.now() - s.at > KEEP_MS || shared.size > 40) shared.delete(k);
	const one: Shared = { stage: 'page', told: new Set(), at: Date.now(), done: null! };
	one.done = how((stage) => {
		one.stage = stage;
		for (const tell of one.told) tell(stage);
	});
	shared.set(key, one);
	// What went wrong may go right the next time.
	one.done.catch(() => shared.get(key) === one && shared.delete(key));
	return one;
}

export const MOST_PASTED = 200_000;

/** Tells how it goes, and ends with the recipe or with why there is none. `again`: from the page, not from before. */
export async function* read(asked: { from?: string; text?: string; again?: boolean }, ways: Ways = {}): AsyncGenerator<News> {
	const url = asked.from ? plainAddress(asked.from) : null;
	const text = asked.text?.trim().slice(0, MOST_PASTED) ?? '';
	if (!url && !text) return yield { error: 'That isn’t a link. Paste the address of a page, or a recipe’s text.', paste: true };
	const key = text ? `text ${await sha256Hex(text)}` : `link ${url}`;
	const one = (!asked.again && shared.get(key)) || start(key, (tell) => (text ? fromPaste(text, tell, ways) : fromLink(url!, tell, ways)));

	let wake = () => {};
	let end: News | null = null;
	const tell = () => wake();
	one.told.add(tell);
	one.done.then((reading) => (end = { reading }), (err) => {
		if (err instanceof NoRecipe) end = { error: err.message, paste: err.paste };
		else if (err instanceof ModelAway) end = { error: err.message, paste: false };
		else {
			console.error('[recipes]', err);
			end = { error: 'That went wrong on the rig. Try it once more.' };
		}
	}).finally(tell);
	try {
		let said: Stage | null = text ? 'page' : null;
		while (!end) {
			if (one.stage !== said) yield { stage: (said = one.stage) };
			else {
				// Something every now and then, or Cloudflare gives up on a slow answer.
				const waited = await new Promise<boolean>((resolve) => {
					const timer = setTimeout(() => resolve(true), 15_000);
					wake = () => (clearTimeout(timer), resolve(false));
				});
				if (waited) yield { waiting: true };
			}
		}
		yield end;
	} finally {
		one.told.delete(tell);
	}
}

