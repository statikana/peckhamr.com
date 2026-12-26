/** Search in the class notes, by section: their passages in the index (search/store.ts, kept by notes/vaultIndex.ts). */
import { mathText } from '../../notes/mathText.ts';
import { plain } from '../../notes/sections.ts';
import { PUBLIC } from './vaultIndex.ts';

export interface NoteHit {
	path: string;
	course: string;
	title: string;
	/** The section's heading; '' for the top of the note. */
	heading: string;
	/** Text around the match, on one line. */
	snippet: string;
	updated_at: number;
}

export interface SectionHit extends NoteHit {
	body: string;
}

const STOP = new Set('a an and are as at be by can did do does explain find for from give has have how i in into is it me of on or show tell that the this to using was were what when where which who why with you'.split(' '));

/** Plain words to an FTS5 query. Quoted, so nothing typed can be query syntax. */
export function ftsWords(q: string): string[] {
	const words = [...new Set(q.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [])].filter((w) => w.length > 1 || /\p{N}/u.test(w));
	const telling = words.filter((w) => !STOP.has(w));
	return (telling.length ? telling : words).slice(0, 16);
}

interface Options {
	course?: string;
	limit?: number;
	/** Only what anyone may read on this day; '' for all of it. */
	publicOn?: string;
}

/** The best sections. All the words first; if too little has them all, any of them. */
export async function searchSections(db: Database, q: string, { course = '', limit = 20, publicOn = '', lastIsPrefix = true }: Options & { lastIsPrefix?: boolean } = {}): Promise<SectionHit[]> {
	const words = ftsWords(q);
	if (!words.length) return [];
	const terms = words.map((w, i) => `"${w}"${lastIsPrefix && i === words.length - 1 ? '*' : ''}`);
	const run = async (match: string) =>
		(
			await db
				.prepare(
					// A hit in the title or heading says more than one in the text.
					`SELECT n.path, p.course, p.title, p.place AS heading, p.body, n.updated_at,
					        snippet(passage_words, 2, '', '', ' … ', 28) AS snippet
					 FROM passage_words w JOIN passages p ON p.id = w.rowid JOIN notes n ON n.path = substr(p.source, 6)
					 WHERE passage_words MATCH ? AND p.kind = 'note' AND (? = '' OR p.course = ?) AND (? = '' OR (${PUBLIC}))
					 ORDER BY bm25(passage_words, 6.0, 4.0, 1.0) LIMIT ?`
				)
				.bind(match, course, course, publicOn, publicOn, limit)
				.all<SectionHit>()
		).results;
	const all = await run(terms.join(' AND '));
	const seen = new Set(all.map((h) => `${h.path}\n${h.heading}`));
	const some = all.length < limit && terms.length > 1 ? (await run(terms.join(' OR '))).filter((h) => !seen.has(`${h.path}\n${h.heading}`)) : [];
	return [...all, ...some].slice(0, limit).map((h) => ({ ...h, snippet: unmarked(h.snippet || h.body.slice(0, 180)) }));
}

/** A cut-out of a note without its markup, some of which may be cut in half. */
export const unmarked = (s: string) =>
	plain(mathText(s.replace(/\s+/g, ' ')))
		.replace(/!?\[\[(?:[^\]|]*\|)?|\]\]/g, '')
		.replace(/\*+|(^|… )(?:[->#]+ )+/g, '$1')
		.trim();

/** One hit per note, its best section. */
export async function searchNotes(db: Database, q: string, { course = '', limit = 20, publicOn = '' }: Options = {}): Promise<NoteHit[]> {
	const out = new Map<string, NoteHit>();
	for (const { body: _, ...hit } of await searchSections(db, q, { course, publicOn, limit: limit * 4 })) if (!out.has(hit.path)) out.set(hit.path, hit);
	return [...out.values()].slice(0, limit);
}
