/** How an answer names its sources: [2] or [2, 5]. A file that's read whole can have more than 99 parts. */
export const CITED = String.raw`\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]`;

export const numbersIn = (cited: string) => cited.split(',').map(Number);

/** The sources a text names. */
export function citedOf<T extends { n: number }>(sources: T[], text: string): T[] {
	const named = new Set([...text.matchAll(new RegExp(CITED, 'g'))].flatMap((m) => numbersIn(m[1])));
	return sources.filter((s) => named.has(s.n));
}
