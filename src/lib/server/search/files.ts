/**
 * The files that say something, for Cosmo's search box: by word, as it's typed, each with the page,
 * slide or minute that says it best. Questions are for Ask, which searches by meaning too.
 */
import { ftsWords, unmarked } from '../notes/search.ts';

export interface FileHit {
	id: string;
	/** "p. 12", "slide 4", "12:34", a heading, or ''. */
	place: string;
	/** Page or slide number, or seconds into a recording; 0 when there's no such thing. */
	at: number;
	snippet: string;
}

export async function searchFiles(index: Database, q: string, limit = 80): Promise<FileHit[]> {
	const words = ftsWords(q);
	if (!words.length) return [];
	// All of the words, the last one as far as it's typed. Names are looked at elsewhere: a word in the
	// title would bring every page of that file.
	const match = `{place body} : (${words.map((w, i) => `"${w}"${i === words.length - 1 ? '*' : ''}`).join(' AND ')})`;
	const { results } = await index
		.prepare(
			`SELECT substr(p.source, 6) AS id, p.place, p.at, snippet(passage_words, 2, '', '', ' … ', 24) AS snippet
			 FROM passage_words JOIN passages p ON p.id = passage_words.rowid
			 WHERE passage_words MATCH ? AND p.source LIKE 'file:%'
			 ORDER BY bm25(passage_words, 0.0, 3.0, 1.0) LIMIT ?`
		)
		.bind(match, limit * 6)
		.all<FileHit>();
	const best = new Map<string, FileHit>();
	for (const h of results) if (!best.has(h.id)) best.set(h.id, { ...h, snippet: unmarked(h.snippet) });
	return [...best.values()].slice(0, limit);
}
