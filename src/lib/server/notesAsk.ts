/**
 * Questions about the class notes, answered by the rig's own model from the notes themselves.
 * The model first says what to search for, the best sections go in the prompt with a number each, and
 * the answer comes back as it's written. Owner only: it's Ryan's GPU, and it pauses for games.
 *
 * The answer is one JSON object per line: {sources}, then {text} many times, then {done} or {error}.
 */
import { getEnvVar } from './cf.ts';
import { searchSections, type SectionHit } from './notesSearch.ts';

const MODEL = 'vault'; // ~/nixos/modules/rig/ml.nix: 32K of context
const MAX_SECTIONS = 12;
const SECTION_CHARS = 5000;
const ALL_CHARS = 40_000;
const OFFLINE = 'The rig’s AI isn’t answering. It’s off, or paused while a game streams.';

export interface AskSource {
	n: number;
	path: string;
	title: string;
	heading: string;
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

/** What to look up for a question: names of things, not the question's own small words. */
async function searchTerms(base: string, question: string, before: Turn[], fetcher: Fetcher, signal?: AbortSignal): Promise<string[]> {
	const context = before.length ? `Earlier question: ${before.at(-1)!.question}\n` : '';
	const res = await chat(
		base,
		{
			stream: false,
			messages: [{ role: 'user', content: `${context}A student asks about their class notes: "${question}"\nGive up to 3 short searches (1 to 4 words each) for a keyword search in the notes: the technical terms a textbook would use for this.` }],
			format: { type: 'object', properties: { searches: { type: 'array', items: { type: 'string' }, maxItems: 3 } }, required: ['searches'] },
			options: { temperature: 0, num_predict: 120 }
		},
		fetcher,
		signal
	);
	try {
		const d = JSON.parse(((await res.json()) as { message: { content: string } }).message.content) as { searches: unknown[] };
		return d.searches.map(String).filter(Boolean).slice(0, 3);
	} catch {
		return [];
	}
}

/** Topic pages end in lists of links to other notes: they name everything and explain nothing. */
const onlyLinks = (body: string) => body.replace(/\[\[[^\]]*\]\]/g, '').length < 0.5 * body.length;

/** Sections that come up high in several searches come first. */
export async function findSections(db: D1Database, searches: string[], course = ''): Promise<SectionHit[]> {
	const found = new Map<string, { hit: SectionHit; score: number }>();
	for (const q of searches) {
		const hits = await searchSections(db, q, { course, limit: 40, lastIsPrefix: false });
		hits.forEach((hit, i) => {
			const key = `${hit.path}\n${hit.heading}`;
			const old = found.get(key);
			found.set(key, { hit, score: (old?.score ?? 0) + 1 / (10 + i) });
		});
	}
	const out: SectionHit[] = [];
	const perNote = new Map<string, number>();
	let chars = 0;
	for (const { hit } of [...found.values()].sort((a, b) => b.score - a.score)) {
		const n = perNote.get(hit.path) ?? 0;
		if (n >= 4 || hit.body.length < 20 || onlyLinks(hit.body)) continue; // several notes rather than all of one
		if (out.length >= MAX_SECTIONS || chars > ALL_CHARS) break;
		perNote.set(hit.path, n + 1);
		chars += Math.min(hit.body.length, SECTION_CHARS);
		out.push(hit);
	}
	return out;
}

const RULES = `You answer a University of Michigan student's questions from their own class notes, given below as numbered sections.
- Use the sections. Cite them like [2] right after what comes from them. Cite only sections you used.
- If they don't answer the question, say so in the first sentence. You may then add what you know, clearly marked as not from the notes.
- If sections disagree, say so.
- Be direct and compact: the answer first, then the reasoning or derivation if it helps. Obsidian Markdown; math as $...$ and $$...$$. No emoji.`;

export function askNotes(db: D1Database, platform: App.Platform | undefined, ask: { question: string; course?: string; before?: Turn[] }, signal?: AbortSignal, fetcher: Fetcher = fetch): ReadableStream<Uint8Array> {
	const base = getEnvVar(platform, 'OLLAMA_URL') || 'http://127.0.0.1:11434';
	const enc = new TextEncoder();
	const stop = new AbortController();
	signal?.addEventListener('abort', () => stop.abort());
	return new ReadableStream({
		async start(out) {
			const say = (o: unknown) => out.enqueue(enc.encode(`${JSON.stringify(o)}\n`));
			try {
				const before = (ask.before ?? []).slice(-2);
				const terms = await searchTerms(base, ask.question, before, fetcher, stop.signal);
				const hits = await findSections(db, [ask.question, ...terms], ask.course);
				say({ sources: hits.map((h, i): AskSource => ({ n: i + 1, path: h.path, title: h.title, heading: h.heading })) });
				const sections = hits.map((h, i) => `[${i + 1}] ${h.title}${h.heading && h.heading !== h.title ? ` > ${h.heading}` : ''}\n${h.body.slice(0, SECTION_CHARS)}`).join('\n\n---\n\n');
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
							{ role: 'user', content: `${sections ? `Sections from my notes:\n\n${sections}` : 'Nothing in my notes matched.'}\n\n===\n\nMy question: ${ask.question}` }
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
				if (!stop.signal.aborted) say({ error: (err as Error).message });
			}
			try {
				out.close();
			} catch {
				// they left
			}
		},
		cancel: () => stop.abort()
	});
}
