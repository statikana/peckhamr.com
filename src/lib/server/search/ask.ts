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
 * How good 2 and 3 are is measured by scripts/search-eval.ts, on questions kept in Cosmo.
 *
 * The answer is one JSON object per line: {state}, {sources}, then {text} many times, then {done}
 * or {error}.
 */
import { env } from '../platform/services.ts';
import { searchPassages, type PassageHit, type SearchScope } from './hybrid.ts';
import { rerank } from './rerank.ts';
import type { PassageKind } from './store.ts';

const MODEL = 'vault'; // ~/nixos/modules/rig/gpu/ml.nix: 32K of context
/** Candidates the model reads to pick from, and how many it answers from. */
const CANDIDATES = 28;
const SOURCES = 10;
const PER_SOURCE = 5;
const PASSAGE_CHARS = 5000;
const ALL_CHARS = 42_000;
const OFFLINE = 'The rig’s AI isn’t answering. It’s off, or paused while a game streams.';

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

async function chat(base: string, body: Record<string, unknown>, fetcher: Fetcher, signal?: AbortSignal): Promise<Response> {
	const res = await fetcher(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: MODEL, think: false, ...body }), signal }).catch((err) => {
		throw (err as Error).name === 'AbortError' ? err : new Error(OFFLINE);
	});
	if (!res.ok) throw new Error(res.status === 503 ? OFFLINE : `The rig’s AI answered ${res.status}`);
	return res;
}

/** The question on its own ("and for two photons?" becomes whole), and what to look up for it. */
async function plan(base: string, question: string, before: Turn[], fetcher: Fetcher, signal?: AbortSignal): Promise<{ question: string; searches: string[] }> {
	const earlier = before.map((t) => `Q: ${t.question}\nA: ${t.answer.slice(0, 600)}`).join('\n\n');
	const res = await chat(
		base,
		{
			stream: false,
			messages: [
				{
					role: 'user',
					content: `${earlier ? `Earlier in this conversation:\n${earlier}\n\n` : ''}A student asks: "${question}"\n\nGive "question": the same question, complete by itself${earlier ? ' (say what words like "it" or "the other one" refer to)' : ''}. And "searches": up to 3 short searches (1 to 5 words) for their course material and files, with the technical terms a textbook or lecture would use.`
				}
			],
			format: { type: 'object', properties: { question: { type: 'string' }, searches: { type: 'array', items: { type: 'string' }, maxItems: 3 } }, required: ['question', 'searches'] },
			options: { temperature: 0, num_predict: 200 }
		},
		fetcher,
		signal
	);
	try {
		const d = JSON.parse(((await res.json()) as { message: { content: string } }).message.content) as { question?: unknown; searches?: unknown[] };
		return { question: String(d.question || question).slice(0, 1000), searches: (d.searches ?? []).map(String).filter(Boolean).slice(0, 3) };
	} catch {
		return { question, searches: [] };
	}
}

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
	const perSource = new Map<string, number>();
	const seen: Array<Set<string>> = [];
	const candidates: PassageHit[] = [];
	for (const h of hits) {
		const n = perSource.get(h.source) ?? 0;
		if (n >= PER_SOURCE || h.body.length < 20 || onlyLinks(h.body)) continue;
		const words = wordsOf(h.body);
		if (seen.some((s) => sameAs(s, words))) continue;
		seen.push(words);
		perSource.set(h.source, n + 1);
		if (candidates.push(h) >= limit) break;
	}
	return candidates;
}

/** The best passages for a question, the ones that answer it first. */
export async function findPassages(index: Database, question: string, searches: string[], scope: SearchScope, fetcher: Fetcher = fetch, signal?: AbortSignal, onRead?: (n: number) => void): Promise<PassageHit[]> {
	const candidates = await candidatesFor(index, question, searches, scope, CANDIDATES, fetcher, signal);
	onRead?.(candidates.length);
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

const KINDS: Record<PassageKind, string> = { note: 'their notes', pdf: 'PDF', slides: 'slides', doc: 'document', text: 'text file', transcript: 'lecture recording, transcribed', ocr: 'picture, read by OCR' };

const RULES = `You answer a University of Michigan student's questions from their own material, given below as numbered passages: class notes, lecture slides and recordings, homework, exams, solutions, syllabi and other files.
- Use the passages. Cite them like [2] right after what comes from them. Cite only passages you used, never a number that isn't below.
- If they don't answer the question, say so in the first sentence. You may then add what you know, clearly marked as not from their material.
- If passages disagree, say so, and which is which (an official solution or slide over a transcript).
- Transcripts and OCR have mistakes ("shore noise" is shot noise): read them for what was meant.
- Be direct and compact: the answer first, then the reasoning or derivation if it helps. Obsidian Markdown; math as $...$ and $$...$$. No emoji.`;

export function ask(
	index: Database,
	asked: { question: string; course?: string; notesOnly?: boolean; before?: Turn[] },
	signal?: AbortSignal,
	fetcher: Fetcher = fetch,
	/** Told at the end what was asked and what it was answered from. */
	remember: (asked: { question: string; course: string; found: Array<{ source: string; place: string }>; outcome: string }) => void = () => {}
): ReadableStream<Uint8Array> {
	const base = env('OLLAMA_URL') || 'http://127.0.0.1:11434';
	const enc = new TextEncoder();
	const stop = new AbortController();
	signal?.addEventListener('abort', () => stop.abort());
	return new ReadableStream({
		async start(out) {
			const say = (o: unknown) => out.enqueue(enc.encode(`${JSON.stringify(o)}\n`));
			let about = asked.question;
			let found: Array<{ source: string; place: string }> = [];
			let outcome = 'done';
			try {
				const before = (asked.before ?? []).slice(-2);
				const { question, searches } = await plan(base, asked.question, before, fetcher, stop.signal);
				if (before.length) about = question; // "and for two photons?" means nothing by itself
				const hits = await findPassages(index, question, searches, { course: asked.course, notesOnly: asked.notesOnly }, fetcher, stop.signal, (n) => say({ state: 'reading', count: n }));
				found = hits.map((h) => ({ source: h.source, place: h.place }));
				say({
					sources: hits.map((h, i): AskSource => ({ n: i + 1, kind: h.kind, id: h.source.slice(5), title: h.title, place: h.place, at: h.at, text: h.body.slice(0, 700) }))
				});
				let chars = 0;
				const passages: string[] = [];
				for (const [i, h] of hits.entries()) {
					const body = (await bodyOf(index, h)).slice(0, PASSAGE_CHARS);
					if ((chars += body.length) > ALL_CHARS) break;
					passages.push(`[${i + 1}] ${h.title}${h.place && h.place !== h.title ? `, ${h.place}` : ''} (${KINDS[h.kind]})\n${body}`);
				}
				const res = await chat(
					base,
					{
						stream: true,
						messages: [
							{ role: 'system', content: RULES },
							...before.flatMap((t) => [
								{ role: 'user', content: t.question },
								{ role: 'assistant', content: t.answer.slice(0, 3000) }
							]),
							{ role: 'user', content: `${passages.length ? `Passages from my material:\n\n${passages.join('\n\n---\n\n')}` : 'Nothing in my material matched.'}\n\n===\n\nMy question: ${asked.question}` }
						],
						options: { temperature: 0.2, num_predict: 2500 }
					},
					fetcher,
					stop.signal
				);
				let rest = '';
				const dec = new TextDecoder();
				for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
					const lines = (rest + dec.decode(chunk, { stream: true })).split('\n');
					rest = lines.pop()!;
					for (const l of lines) {
						if (!l.trim()) continue;
						const d = JSON.parse(l) as { message?: { content?: string }; error?: string };
						if (d.error) throw new Error(`The rig’s AI stopped: ${d.error}`);
						if (d.message?.content) say({ text: d.message.content });
					}
				}
				say({ done: true });
			} catch (err) {
				outcome = stop.signal.aborted ? 'stopped' : (err as Error).message.slice(0, 200);
				if (!stop.signal.aborted) say({ error: (err as Error).message });
			}
			remember({ question: about, course: asked.course ?? '', found, outcome });
			try {
				out.close();
			} catch {
				// they left
			}
		},
		cancel: () => stop.abort()
	});
}
