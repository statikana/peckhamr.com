/**
 * The last step of a search: the rig's model reads the best candidates (search/hybrid.ts) and puts
 * the ones that answer the question first. Search by words and by meaning only sees how alike two
 * texts are; the model can tell a passage that answers a question from one that only mentions it.
 * When it's away or answers nonsense, the order stays as it was.
 */
import { env } from '../platform/services.ts';
import type { PassageHit } from './hybrid.ts';

const MODEL = 'vault';
/** Characters of each candidate the model sees. */
const SHOWN = 900;

export async function rerank(question: string, hits: PassageHit[], keep: number, fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<PassageHit[]> {
	if (hits.length < 2) return hits.slice(0, keep);
	const list = hits.map((h, i) => `[${i + 1}] ${h.title}${h.place ? ` (${h.place})` : ''}\n${h.body.slice(0, SHOWN)}`).join('\n\n');
	const res = await fetcher(`${env('OLLAMA_URL') || 'http://127.0.0.1:11434'}/api/chat`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			model: MODEL,
			think: false,
			stream: false,
			messages: [
				{
					role: 'user',
					content: `Passages from a student's course material:\n\n${list}\n\n===\n\nQuestion: ${question}\n\nWhich passages help answer it? Give their numbers, the most useful first: the ones that state the answer before the ones that only touch the topic. Leave out passages that don't help. At most ${keep}.`
				}
			],
			format: { type: 'object', properties: { best: { type: 'array', items: { type: 'integer', minimum: 1, maximum: hits.length }, maxItems: keep } }, required: ['best'] },
			options: { temperature: 0, num_predict: 200 }
		}),
		signal
	}).catch(() => null);
	if (!res?.ok) return hits.slice(0, keep);
	let best: number[] = [];
	try {
		best = (JSON.parse(((await res.json()) as { message: { content: string } }).message.content) as { best: number[] }).best;
	} catch {
		// keep the order it came in
	}
	const chosen = [...new Set(best)].map((n) => hits[n - 1]).filter(Boolean);
	// What the model left out still follows, in case it was too strict: the answer step decides.
	return [...chosen, ...hits.filter((h) => !chosen.includes(h))].slice(0, keep);
}
