/** Words for the search in passages, and the text it gives back. */
import { mathText } from '../../notes/mathText.ts';
import { plain } from '../../notes/sections.ts';

const STOP = new Set('a an and are as at be by can did do does explain find for from give has have how i in into is it me of on or show tell that the this to using was were what when where which who why with you'.split(' '));

/** Plain words to an FTS5 query. Quoted, so nothing typed can be query syntax. */
export function ftsWords(q: string): string[] {
	const words = [...new Set(q.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [])].filter((w) => w.length > 1 || /\p{N}/u.test(w));
	const telling = words.filter((w) => !STOP.has(w));
	return (telling.length ? telling : words).slice(0, 16);
}

/** A cut-out of a note without its markup, some of which may be cut in half. */
export const unmarked = (s: string) =>
	plain(mathText(s.replace(/\s+/g, ' ')))
		.replace(/!?\[\[(?:[^\]|]*\|)?|\]\]/g, '')
		.replace(/\*+|(^|… )(?:[->#]+ )+/g, '$1')
		.trim();
