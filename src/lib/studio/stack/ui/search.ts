/** Finds actions by their name, or by what else people call them. */
import type { Action } from '../action.ts';

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Words that say nothing about what's wanted. */
const EMPTY = new Set(['a', 'an', 'the', 'to', 'it', 'in', 'of', 'on', 'my', 'make', 'do', 'get', 'picture', 'photo', 'image', 'and', 'with', 'by']);

/** The best first: the name begins with it, then a word of the name, then the other words. Every word has to be found. */
export function search(actions: Action[], query: string): Action[] {
	const all = plain(query).split(/\s+/).filter(Boolean);
	const told = all.filter((w) => !EMPTY.has(w));
	const words = told.length ? told : all;
	const rank = (a: Action) => {
		const name = plain(a.name);
		const own = name.split(/\s+/);
		const others = plain(`${a.words} ${a.group}`).split(/\s+/);
		let worst = 0;
		for (const w of words) {
			const at = name.startsWith(w) ? 0 : own.some((o) => o.startsWith(w)) ? 1 : others.some((o) => o.startsWith(w)) ? 2 : w.length > 3 && others.some((o) => o.length > 3 && w.startsWith(o)) ? 3 : 9;
			worst = Math.max(worst, at);
		}
		return worst;
	};
	return actions.map((a) => ({ a, r: rank(a) })).filter((x) => x.r < 9).sort((x, y) => x.r - y.r).map((x) => x.a);
}
