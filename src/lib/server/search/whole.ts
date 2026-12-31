/**
 * A file (or a few, or a note) as one text for the model: all of it, in order, in numbered parts, so
 * "summarize this" works and an answer can still say which page or minute it means. It's put together
 * from the passages in the index, which overlap a little where a long page was cut.
 */
import type { AskSource } from './ask.ts';
import type { PassageHit } from './hybrid.ts';
import { KINDS } from './store.ts';

/**
 * What fits, in tokens: the model's 32,768, less its answer (2,500), its rules and the question (1,000),
 * two earlier answers (2,500), a photo (2,500), and a tenth for `tokensIn` being off. An 80-minute
 * lecture is 16,000 to 20,000.
 */
const ROOM = 22_000;

/**
 * About how many tokens the model makes of a text: a word is one for every five letters, any other sign
 * is one. Checked against the model (December 2026): right for tables, 2% too few for German, 11% too many
 * for English and math, 37% for code.
 */
export function tokensIn(text: string): number {
	let n = 0;
	for (const [w] of text.matchAll(/\p{L}+|[^\p{L}\s]|\n/gu)) n += Math.max(1, w.length / 5);
	return Math.ceil(n);
}

/** How much of the end of `a` comes again at the start of `b`. A few letters can be chance. */
function overlap(a: string, b: string): number {
	for (let n = Math.min(200, a.length, b.length); n >= 20; n--) if (a.endsWith(b.slice(0, n))) return n;
	return 0;
}

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** All of these sources (store.ts), or null if it's more than the model can read at once. */
export async function readWhole(index: Database, sources: string[], room = ROOM): Promise<{ text: string; parts: AskSource[] } | null> {
	const inside = 'FROM passages WHERE source IN (SELECT value FROM json_each(?))';
	const only = JSON.stringify(sources);
	const size = (await index.prepare(`SELECT COALESCE(SUM(LENGTH(body)), 0) AS n ${inside}`).bind(only).first<{ n: number }>())!.n;
	if (!size || size > 6 * room) return null; // no need to read a book to know
	const rows = (await index.prepare(`SELECT source, kind, title, place, at, body ${inside} ORDER BY id`).bind(only).all<Omit<PassageHit, 'id' | 'course' | 'score'>>()).results;
	const files = [...Map.groupBy(rows, (r) => r.source).values()].sort((a, b) => byName.compare(a[0].title, b[0].title));

	const parts: AskSource[] = [];
	const text = files.map((pieces) => {
		const said: string[] = [];
		let last: (typeof pieces)[number] | undefined;
		for (const p of pieces) {
			const again = last ? overlap(last.body, p.body) : 0;
			if (last && last.place === p.place && last.at === p.at) said[said.length - 1] += again ? p.body.slice(again) : `\n${p.body}`;
			else {
				parts.push({ n: parts.length + 1, kind: p.kind, id: p.source.slice(5), title: p.title, place: p.place, at: p.at, text: p.body.slice(0, 700) });
				said.push(`[${parts.length}]${p.place ? ` ${p.place}` : ''}\n${p.body.slice(again).trimStart()}`);
			}
			last = p;
		}
		return `${pieces[0].title} (${KINDS[pieces[0].kind]}):\n\n${said.join('\n\n')}`;
	});
	const all = text.join('\n\n---\n\n');
	return tokensIn(all) > room ? null : { text: all, parts };
}
