/**
 * The last step of a search: the rig's model reads the best candidates (search/hybrid.ts) and puts
 * the ones that answer the question first. Search by words and by meaning only sees how alike two
 * texts are; the model can tell a passage that answers a question from one that only mentions it.
 * When it's away or answers nonsense, the order stays as it was.
 */
import { replyAs } from '../platform/model.ts';
import type { PassageHit } from './hybrid.ts';

/** Characters of each candidate the model sees. */
const SHOWN = 900;

export async function rerank(question: string, hits: PassageHit[], keep: number, fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<PassageHit[]> {
	if (hits.length < 2) return hits.slice(0, keep);
	const list = hits.map((h, i) => `[${i + 1}] ${h.title}${h.place ? ` (${h.place})` : ''}\n${h.body.slice(0, SHOWN)}`).join('\n\n');
	const answer = await replyAs<{ best: number[] }>(
		{ type: 'object', properties: { best: { type: 'array', items: { type: 'integer', minimum: 1, maximum: hits.length }, maxItems: keep } }, required: ['best'] },
		{
			messages: `Passages from a student's course material:\n\n${list}\n\n===\n\nQuestion: ${question}\n\nWhich passages help answer it? Give their numbers, the most useful first: the ones that state the answer before the ones that only touch the topic. Leave out passages that don't help. At most ${keep}.`,
			most: 200,
			fetcher,
			signal
		}
	).catch(() => null);
	const chosen = [...new Set(answer?.best ?? [])].map((n) => hits[n - 1]).filter(Boolean);
	// What the model left out still follows, in case it was too strict: the answer step decides.
	return [...chosen, ...hits.filter((h) => !chosen.includes(h))].slice(0, keep);
}
