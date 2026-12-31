/**
 * Search over everything in the index, by words (BM25) and by meaning (search/vectors.ts) at once.
 * Each finds things the other misses: words find names, symbols and exact terms; meaning finds the
 * passage that explains what the question describes in other words. Their rankings are merged by
 * reciprocal rank fusion, so neither's scores have to be comparable to the other's.
 */
import { ftsWords } from './words.ts';
import type { PassageKind } from './store.ts';
import { nearest } from './vectors.ts';

export interface PassageHit {
	id: number;
	source: string;
	kind: PassageKind;
	title: string;
	course: string;
	place: string;
	at: number;
	body: string;
	/** Fused rank score: only good for ordering. */
	score: number;
}

export interface SearchScope {
	/** A course in the vault, or '' for everything. */
	course?: string;
	/** Only the class notes. */
	notesOnly?: boolean;
	/** Only these files and notes (store.ts says how they're named). */
	sources?: string[];
}

const RRF = 60;
const EACH = 60;

/** The passages of a scope, as a condition on the table `p`, and what to bind for it. */
const INSIDE = "(? = '' OR p.course = ?) AND (? = 0 OR p.kind = 'note') AND (? IS NULL OR p.source IN (SELECT value FROM json_each(?)))";
function inside({ course = '', notesOnly, sources }: SearchScope): unknown[] {
	const only = sources ? JSON.stringify(sources) : null;
	return [course, course, notesOnly ? 1 : 0, only, only];
}

/** Passages by word: all the words first; if too little has them all, any of them. */
export async function byWords(index: Database, query: string, k: number, scope: SearchScope = {}): Promise<number[]> {
	const words = ftsWords(query);
	if (!words.length) return [];
	const run = async (match: string) =>
		(
			await index
				.prepare(
					`SELECT p.id FROM passage_words w JOIN passages p ON p.id = w.rowid
					 WHERE passage_words MATCH ? AND ${INSIDE}
					 ORDER BY bm25(passage_words, 5.0, 3.0, 1.0) LIMIT ?`
				)
				.bind(match, ...inside(scope), k)
				.all<{ id: number }>()
		).results.map((r) => r.id);
	const terms = words.map((w) => `"${w}"`);
	const all = await run(terms.join(' AND '));
	if (all.length >= k || terms.length < 2) return all;
	const seen = new Set(all);
	return [...all, ...(await run(terms.join(' OR '))).filter((id) => !seen.has(id))].slice(0, k);
}

/**
 * The best passages for a set of queries (the question and some searches made from it). `byMeaning`
 * is false when the rig's AI was away, and only words were searched.
 */
export async function searchPassages(
	index: Database,
	queries: string[],
	limit: number,
	scope: SearchScope = {},
	fetcher: typeof fetch = fetch,
	signal?: AbortSignal
): Promise<{ hits: PassageHit[]; byMeaning: boolean }> {
	const only =
		scope.course || scope.notesOnly || scope.sources
			? new Set((await index.prepare(`SELECT p.id FROM passages p WHERE ${INSIDE}`).bind(...inside(scope)).all<{ id: number }>()).results.map((r) => r.id))
			: undefined;
	const score = new Map<number, number>();
	const add = (ids: number[], weight: number) => ids.forEach((id, i) => score.set(id, (score.get(id) ?? 0) + weight / (RRF + i + 1)));
	let byMeaning = false;
	for (const [i, q] of queries.entries()) {
		const weight = i === 0 ? 1 : 0.7; // the question itself counts most
		add(await byWords(index, q, EACH, scope), weight);
		const near = await nearest(index, q, EACH, only, fetcher, signal);
		byMeaning ||= near.length > 0;
		add(near.map((n) => n.id), weight);
	}
	const top = [...score].sort((a, b) => b[1] - a[1]).slice(0, limit);
	if (!top.length) return { hits: [], byMeaning };
	const rows = (
		await index
			.prepare(`SELECT id, source, kind, title, course, place, at, body FROM passages WHERE id IN (${top.map(() => '?').join(', ')})`)
			.bind(...top.map(([id]) => id))
			.all<Omit<PassageHit, 'score'>>()
	).results;
	const byId = new Map(rows.map((r) => [r.id, r]));
	return { hits: top.flatMap(([id, s]) => (byId.has(id) ? [{ ...byId.get(id)!, score: s }] : [])), byMeaning };
}
