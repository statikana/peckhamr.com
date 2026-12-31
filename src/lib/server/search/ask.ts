/**
 * Questions about anything in the index: class notes and Cosmo's documents (PDFs, slides, Word and
 * text files, recordings, scans). Owner only: it's Ryan's GPU, and it pauses for games.
 *
 *   1. the model turns the question (with what was asked before) into one that stands on its own,
 *      and names a few searches
 *   2. search by words and by meaning (hybrid.ts), merged
 *   3. the model puts the passages that answer it first (rerank.ts)
 *   4. it answers from the best ones, citing them by number: page, slide or minute included
 *
 * With a photo, the model says in step 1 what's on it, and has it again in step 4. A question can be
 * about one file or folder (scope.ts): if all of it fits, the model reads it in order (whole.ts) and
 * nothing is searched.
 *
 * How good 2 and 3 are is measured by scripts/search-eval.ts, on questions kept in Cosmo.
 *
 * `ask` only answers. Conversations are kept, and answers followed, by conversations.ts.
 */
import { replyAs, writing, type ModelMessage } from '../platform/model.ts';
import { searchPassages, type PassageHit, type SearchScope } from './hybrid.ts';
import { rerank } from './rerank.ts';
import type { Subject } from './scope.ts';
import { KINDS, type PassageKind } from './store.ts';
import { readWhole } from './whole.ts';

/** Candidates the model reads to pick from, and how many it answers from. */
const CANDIDATES = 28;
const SOURCES = 10;
/** From one file or folder there can be more: its passages are short, and it's about nothing else. */
const SOURCES_OF_ONE = 20;
const PER_SOURCE = 5;
const PASSAGE_CHARS = 5000;
/** Fits the model's 32K of context, with room for the answer. */
const ALL_CHARS = 42_000;

export interface AskSource {
	n: number;
	kind: PassageKind;
	/** The note's path in the vault, or the file's id in Cosmo. */
	id: string;
	title: string;
	/** A heading, "p. 12", "slide 4" or "12:34". */
	place: string;
	/** Page, slide or second; 0 when there's no such thing. */
	at: number;
	/** What the model read, to check it at a glance. */
	text: string;
}
export interface Turn {
	question: string;
	answer: string;
}

type Fetcher = typeof fetch;

/** What's asked, and what comes with it. */
export interface Asking {
	/** Can be empty with a photo: then it means where this was covered. */
	question: string;
	/** What was asked before it, the last one last. */
	before?: Turn[];
	/** What it's about, if not everything. */
	about?: Subject;
	/** A JPEG or PNG in base64. `earlier`: it came with a question before this one. */
	photo?: { data: string; earlier: boolean };
}

/** What comes of it, in this order. Only `text` comes more than once. */
export type Step =
	/** The question complete by itself, if it wasn't: for a follow-up, or with what's on the photo. */
	| { whole: string }
	/** Passages it picks from. */
	| { reading: number }
	/** What it answers from, and how much of a file or folder that is. */
	| { sources: AskSource[]; read: '' | 'whole' | 'parts' }
	| { text: string };

/** The question on its own ("and for two photons?" becomes whole), and what to look up for it. */
async function plan({ question, photo, about }: Asking, before: Turn[], fetcher: Fetcher, signal?: AbortSignal): Promise<{ question: string; searches: string[] }> {
	const earlier = before.map((t) => `Q: ${t.question}\nA: ${t.answer.slice(0, 600)}`).join('\n\n');
	const said = `${earlier ? `Earlier in this conversation:\n${earlier}\n\n` : ''}A student asks${about?.words ? ` about ${about.words}` : ''}: "${question || WHERE}"`;
	const searches = `up to 3 short searches (1 to 5 words) for their course material and files, with the technical terms a textbook or lecture would use.`;
	const fields = { question: { type: 'string' }, searches: { type: 'array', items: { type: 'string' }, maxItems: 3 } };
	try {
		if (photo) {
			const d = await replyAs<{ photo?: unknown; question?: unknown; searches?: unknown[] }>(
				{ type: 'object', properties: { photo: { type: 'string' }, ...fields }, required: ['photo', 'question', 'searches'] },
				{
					messages: [
						{
							role: 'user',
							content: `${said}\n\nThe photo ${photo.earlier ? 'came with an earlier question, and may or may not matter for this one' : 'comes with it'}: a slide, a board, a page of notes or a book, a homework problem or a plot.\n\nGive "photo": what's on it, in one sentence, with the topic and the names, terms and formulas that tell it from others. "question": the same question, complete by itself: say what words like "this" refer to. And "searches": ${searches}`,
							images: [photo.data]
						}
					],
					most: 400,
					fetcher,
					signal
				}
			);
			const asks = question ? String(d.question || question) : WHERE;
			return { question: (photo.earlier ? asks : `${asks} ${String(d.photo || '')}`).trim().slice(0, 1000), searches: searchesIn(d.searches) };
		}
		const d = await replyAs<{ question?: unknown; searches?: unknown[] }>(
			{ type: 'object', properties: fields, required: ['question', 'searches'] },
			{
				messages: `${said}\n\nGive "question": the same question, complete by itself${earlier ? ' (say what words like "it" or "the other one" refer to)' : ''}. And "searches": ${searches}`,
				most: 200,
				fetcher,
				signal
			}
		);
		return { question: String(d.question || question).slice(0, 1000), searches: searchesIn(d.searches) };
	} catch (err) {
		if (err instanceof SyntaxError) return { question: question || WHERE, searches: [] };
		throw err;
	}
}
const searchesIn = (found: unknown[] = []) => found.map(String).filter(Boolean).slice(0, 3);

/** What a photo without a question asks. */
export const WHERE = 'Where did we cover this?';

/** Topic pages end in lists of links to other notes: they name everything and explain nothing. */
const onlyLinks = (body: string) => body.replace(/\[\[[^\]]*\]\]/g, '').length < 0.5 * body.length;

const wordsOf = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []);
/** The same page again: a copy of the file, or a slide that builds up over several pages. */
function sameAs(a: Set<string>, b: Set<string>): boolean {
	const [small, big] = a.size < b.size ? [a, b] : [b, a];
	if (small.size < 8 || small.size < 0.6 * big.size) return false;
	let shared = 0;
	for (const w of small) if (big.has(w)) shared++;
	return shared >= 0.85 * small.size;
}

/** What the search finds, best guess first: a few from each source at most, no copies. */
async function candidatesFor(index: Database, question: string, searches: string[], scope: SearchScope, limit: number, fetcher: Fetcher, signal?: AbortSignal): Promise<PassageHit[]> {
	const { hits } = await searchPassages(index, [question, ...searches], limit * 2, scope, fetcher, signal);
	const most = Math.max(PER_SOURCE, Math.ceil(limit / (scope.sources?.length || limit)));
	const perSource = new Map<string, number>();
	const seen: Array<Set<string>> = [];
	const candidates: PassageHit[] = [];
	for (const h of hits) {
		const n = perSource.get(h.source) ?? 0;
		if (n >= most || h.body.length < 20 || onlyLinks(h.body)) continue;
		const words = wordsOf(h.body);
		if (seen.some((s) => sameAs(s, words))) continue;
		seen.push(words);
		perSource.set(h.source, n + 1);
		if (candidates.push(h) >= limit) break;
	}
	return candidates;
}

/** The best passages for a question, the ones that answer it first. */
export async function findPassages(index: Database, question: string, searches: string[], scope: SearchScope, fetcher: Fetcher = fetch, signal?: AbortSignal): Promise<PassageHit[]> {
	const candidates = await candidatesFor(index, question, searches, scope, CANDIDATES, fetcher, signal);
	return rerank(question, candidates, SOURCES, fetcher, signal);
}

export interface FoundPassage {
	title: string;
	place: string;
	kind: string;
	course: string;
	/** Opens at the page, slide or minute. */
	link: string;
	text: string;
}

/**
 * For another model that is already talking, like the chat's (notes/api, passages): the same search
 * without the ranking step, which would push that model off the GPU. It can judge for itself.
 */
export async function passagesFor(index: Database, question: string, scope: SearchScope, limit: number, site: string, fetcher: Fetcher = fetch, signal?: AbortSignal): Promise<FoundPassage[]> {
	const hits = await candidatesFor(index, question, [], scope, limit, fetcher, signal);
	return Promise.all(
		hits.map(async (h) => ({
			title: h.title,
			place: h.place,
			kind: KINDS[h.kind],
			course: h.course,
			link: h.kind === 'note' ? `${site}/notes/?note=${encodeURIComponent(h.source.slice(5))}${h.place ? `#${encodeURIComponent(h.place)}` : ''}` : `${site}/cosmo/#file=${encodeURIComponent(h.source.slice(5))}${h.at ? `&at=${h.at}` : ''}`,
			text: (await bodyOf(index, h)).slice(0, 2500)
		}))
	);
}

/** A passage as the model reads it: a recording's with the minutes around it. */
async function bodyOf(index: Database, h: PassageHit): Promise<string> {
	if (h.kind !== 'transcript' || !h.at) return h.body;
	const around = (
		await index
			.prepare(`SELECT at, body FROM passages WHERE source = ? AND id IN (?, ?)`)
			.bind(h.source, h.id - 1, h.id + 1)
			.all<{ at: number; body: string }>()
	).results;
	const [before, after] = [around.find((a) => a.at < h.at), around.find((a) => a.at > h.at)];
	return [before && before.body.slice(-500), h.body, after && after.body.slice(0, 500)].filter(Boolean).join(' ');
}

const HOW = `- Transcripts and OCR have mistakes ("shore noise" is shot noise): read them for what was meant.
- Be direct and compact: the answer first, then the reasoning or derivation if it helps. Obsidian Markdown; math as $...$ and $$...$$. No emoji.`;

const RULES = `You answer a University of Michigan student's questions from their own material, given below as numbered passages: class notes, lecture slides and recordings, homework, exams, solutions, syllabi and other files.
- Use the passages. Cite them like [2] right after what comes from them. Cite only passages you used, never a number that isn't below.
- If they don't answer the question, say so in the first sentence. You may then add what you know, clearly marked as not from their material.
- If passages disagree, say so, and which is which (an official solution or slide over a transcript).
${HOW}`;

const rulesForAll = (words: string) => `You answer a University of Michigan student's questions about ${words}. All of it is given below, in order, in numbered parts.
- Answer from it. Cite the parts like [2] right after what comes from them. Cite only parts you used, never a number that isn't below.
- If it doesn't say, say so in the first sentence. You may then add what you know, clearly marked as not from there.
${HOW}`;

const rulesForParts = (words: string) => `
- These are only the parts of ${words} that match the question. If it takes all of it to answer, like a summary does, say that you have only seen parts.`;

const rulesForPhoto = (asked: string) => `
- A photo comes with the question. Read it yourself, handwriting and formulas too. It isn't one of the numbered ones, so it can't be cited.${asked ? '' : `
- They ask where this was covered. Start with the lecture, note or page that covers what's on the photo best, by name, and say what it said there. Then the others, if there are any. If none of them does, say so.`}`;

/** The answer, step by step. Throws ModelAway when the rig's AI isn't there. */
export async function* ask(index: Database, asking: Asking, signal?: AbortSignal, fetcher: Fetcher = fetch): AsyncGenerator<Step> {
	const { question, about, photo } = asking;
	const before = (asking.before ?? []).slice(-2);
	const one = about?.scope.sources;
	const all = one ? await readWhole(index, one) : null;

	let rules = RULES;
	let material: string;
	// What it reads whole needs no searches. A photo still has to be put into words, for the list and what's asked next.
	const planned = !all || photo ? await plan(asking, before, fetcher, signal) : null;
	if (planned && (before.length || photo)) yield { whole: planned.question };
	if (all) {
		rules = rulesForAll(about!.words);
		material = all.text;
		yield { sources: all.parts, read: 'whole' };
	} else {
		const { question: whole, searches } = planned!;
		const candidates = await candidatesFor(index, whole, searches, about?.scope ?? {}, CANDIDATES, fetcher, signal);
		yield { reading: candidates.length };
		const hits = await rerank(whole, candidates, one ? SOURCES_OF_ONE : SOURCES, fetcher, signal);
		let chars = 0;
		const best: Array<PassageHit & { read: string }> = [];
		for (const h of hits) {
			const read = (await bodyOf(index, h)).slice(0, PASSAGE_CHARS);
			if ((chars += read.length) > ALL_CHARS) break;
			best.push({ ...h, read });
		}
		// Pieces of one file read best in the order they have there.
		if (one?.length === 1) best.sort((a, b) => a.id - b.id);
		if (one) rules += rulesForParts(about!.words);
		material = best.length ? `Passages from my material:\n\n${best.map((h, i) => `[${i + 1}] ${h.title}${h.place && h.place !== h.title ? `, ${h.place}` : ''} (${KINDS[h.kind]})\n${h.read}`).join('\n\n---\n\n')}` : 'Nothing in my material matched.';
		yield {
			sources: best.map((h, i): AskSource => ({ n: i + 1, kind: h.kind, id: h.source.slice(5), title: h.title, place: h.place, at: h.at, text: h.body.slice(0, 700) })),
			read: one ? 'parts' : ''
		};
	}
	if (photo) rules += rulesForPhoto(question);

	const messages: ModelMessage[] = [
		{ role: 'system', content: rules },
		...before.flatMap((t) => [
			{ role: 'user' as const, content: t.question },
			{ role: 'assistant' as const, content: t.answer.slice(0, 3000) }
		]),
		{ role: 'user', content: `${material}\n\n===\n\nMy question${photo ? ` (the photo is ${photo.earlier ? 'from earlier' : 'with it'})` : ''}: ${question || WHERE}`, ...(photo ? { images: [photo.data] } : {}) }
	];
	for await (const text of writing({ messages, temperature: 0.2, most: 2500, fetcher, signal })) yield { text };
}
