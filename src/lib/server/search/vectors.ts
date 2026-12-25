/**
 * Passages as vectors, so search finds what a question means and not only its words ("why do both
 * photons leave together" finds Hong-Ou-Mandel). Made by the small embedding model on the rig
 * (Ollama), stored with the passage (passages.embedding, 512 floats of unit length), and compared by
 * brute force: tens of thousands take a few milliseconds.
 *
 * While the rig's AI is off or paused for a game, new passages wait without one and are still found
 * by their words.
 */
import { env } from '../platform/services.ts';

export const EMBED_MODEL = 'qwen3-embedding:0.6b';
export const DIMS = 512;
const BATCH = 48;
/** The model was trained to be told what a query is for; passages go in as they are. */
const QUERY_PREFIX = 'Instruct: Given a student’s question, retrieve passages from course material, notes and documents that help answer it\nQuery: ';

type Fetcher = typeof fetch;
const ollama = () => env('OLLAMA_URL') || 'http://127.0.0.1:11434';

/** Unit vectors for texts, or null when the rig's AI isn't answering. */
export async function embed(texts: string[], fetcher: Fetcher = fetch, signal?: AbortSignal): Promise<Float32Array[] | null> {
	if (!texts.length) return [];
	const res = await fetcher(`${ollama()}/api/embed`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ model: EMBED_MODEL, input: texts, dimensions: DIMS, truncate: true }),
		signal
	}).catch(() => null);
	if (!res?.ok) return null;
	const { embeddings } = (await res.json()) as { embeddings: number[][] };
	if (embeddings.length !== texts.length) return null;
	return embeddings.map(unit);
}

function unit(v: number[]): Float32Array {
	const out = Float32Array.from(v.slice(0, DIMS));
	let n = 0;
	for (const x of out) n += x * x;
	n = Math.sqrt(n) || 1;
	for (let i = 0; i < out.length; i++) out[i] /= n;
	return out;
}

/** What a passage is embedded as: where it's from says a lot about what it's about. */
export const passageText = (p: { title: string; place: string; body: string }) => `${p.title}${p.place ? ` > ${p.place}` : ''}\n${p.body}`;

const bytesOf = (v: Float32Array) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);

/** Vectors for passages that have none yet, for up to `budgetMs`. How many it made, and how many are left. */
export async function embedPending(index: Database, budgetMs = 20_000, fetcher: Fetcher = fetch): Promise<{ made: number; left: number }> {
	const started = Date.now();
	let made = 0;
	while (Date.now() - started < budgetMs) {
		const { results } = await index.prepare('SELECT id, title, place, body FROM passages WHERE embedding IS NULL ORDER BY id DESC LIMIT ?').bind(BATCH).all<{ id: number; title: string; place: string; body: string }>();
		if (!results.length) return { made, left: 0 };
		const vectors = await embed(results.map(passageText), fetcher);
		if (!vectors) break; // the rig's AI is away; next time
		await index.batch(results.map((r, i) => index.prepare('UPDATE passages SET embedding = ? WHERE id = ?').bind(bytesOf(vectors[i]), r.id)));
		made += results.length;
	}
	const left = (await index.prepare('SELECT COUNT(*) AS n FROM passages WHERE embedding IS NULL').first<{ n: number }>())?.n ?? 0;
	return { made, left };
}

interface Matrix {
	changes: number;
	ids: Int32Array;
	rows: Float32Array;
}
const matrices = new WeakMap<Database, Matrix>();

/** Every vector, in memory, read again only when the index changed. */
async function matrix(index: Database): Promise<Matrix> {
	const changes = (await index.prepare('SELECT total_changes() AS n').first<{ n: number }>())!.n;
	const have = matrices.get(index);
	if (have?.changes === changes) return have;
	const { results } = await index.prepare('SELECT id, embedding FROM passages WHERE embedding IS NOT NULL').all<{ id: number; embedding: Uint8Array }>();
	const ids = new Int32Array(results.length);
	const rows = new Float32Array(results.length * DIMS);
	results.forEach((r, i) => {
		ids[i] = r.id;
		rows.set(new Float32Array(r.embedding.buffer.slice(r.embedding.byteOffset, r.embedding.byteOffset + DIMS * 4)), i * DIMS);
	});
	const m = { changes, ids, rows };
	matrices.set(index, m);
	return m;
}

/** The passages closest in meaning, best first. Empty when the rig's AI is away. `only` limits it to some passages. */
export async function nearest(index: Database, query: string, k: number, only?: Set<number>, fetcher: Fetcher = fetch, signal?: AbortSignal): Promise<Array<{ id: number; score: number }>> {
	const v = (await embed([QUERY_PREFIX + query], fetcher, signal))?.[0];
	if (!v) return [];
	const { ids, rows } = await matrix(index);
	const best: Array<{ id: number; score: number }> = [];
	for (let i = 0; i < ids.length; i++) {
		if (only && !only.has(ids[i])) continue;
		let s = 0;
		for (let j = 0, o = i * DIMS; j < DIMS; j++) s += v[j] * rows[o + j];
		if (best.length < k || s > best[best.length - 1].score) {
			let at = best.length;
			while (at > 0 && best[at - 1].score < s) at--;
			best.splice(at, 0, { id: ids[i], score: s });
			if (best.length > k) best.pop();
		}
	}
	return best;
}
