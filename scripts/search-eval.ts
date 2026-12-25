// How well search finds the passage that answers a question, measured on a set of real ones.
//   OLLAMA_URL=http://<rig>:11434 node scripts/search-eval.ts index.sqlite questions.json [--misses] [--only=both,reranked]
//
// questions.json: [{"q": "...", "evidence": "a regex the right passage matches"}]. The set for this
// site is about course material, so it's in Cosmo (Homelab/ask-eval.json), not here. index.sqlite can
// be a copy of the rig's (it holds no secrets).
//
// For each way of searching: how often a right passage is among the first 1, 3, 5, 10 and 20, and
// the mean reciprocal rank (1 = always first).
import { readFileSync } from 'node:fs';
import { openSqlite } from '../src/lib/server/platform/sqlite.ts';
import { findPassages, passagesFor } from '../src/lib/server/search/ask.ts';
import { byWords, searchPassages } from '../src/lib/server/search/hybrid.ts';
import { rerank } from '../src/lib/server/search/rerank.ts';
import { nearest } from '../src/lib/server/search/vectors.ts';

const [file, questions] = process.argv.slice(2);
if (!file || !questions) {
	console.error('usage: node scripts/search-eval.ts index.sqlite questions.json [--misses]');
	process.exit(2);
}
const index = openSqlite(file);
const set = JSON.parse(readFileSync(questions, 'utf8')) as Array<{ q: string; evidence: string }>;
const text = async (ids: number[]) => {
	const { results } = await index.prepare(`SELECT id, title, place, body FROM passages WHERE id IN (${ids.map(() => '?').join(',') || 'NULL'})`).bind(...ids).all<{ id: number; title: string; place: string; body: string }>();
	const by = new Map(results.map((r) => [r.id, r]));
	return ids.map((id) => by.get(id)!);
};
const ways: Record<string, (q: string) => Promise<number[]>> = {
	words: (q) => byWords(index, q, 20),
	meaning: async (q) => (await nearest(index, q, 20)).map((n) => n.id),
	both: async (q) => (await searchPassages(index, [q], 20)).hits.map((h) => h.id),
	// What the chat's models get, as { title, place, text }: no ranking by a model.
	chat: async (q) => {
		const ids = await index.prepare('SELECT id FROM passages WHERE title = ? AND place = ? LIMIT 1');
		return Promise.all((await passagesFor(index, q, {}, 10, '')).map(async (p) => (await ids.bind(p.title, p.place).first<{ id: number }>())!.id));
	},
	// Everything Ask does before it answers (without the extra searches its model thinks of).
	ask: async (q) => (await findPassages(index, q, [], {})).map((h) => h.id),
	reranked: async (q) => (await rerank(q, (await searchPassages(index, [q], 30)).hits, 20)).map((h) => h.id)
};
const K = [1, 3, 5, 10, 20];
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');
for (const [name, way] of Object.entries(ways)) {
	if (only && !only.includes(name)) continue;
	const started = Date.now();
	const ranks: number[] = [];
	const misses: string[] = [];
	for (const { q, evidence } of set) {
		const re = new RegExp(evidence);
		const got = await text(await way(q));
		const at = got.findIndex((p) => re.test(`${p.title}\n${p.body}`)) + 1;
		ranks.push(at);
		if (!at || at > 5) misses.push(`  ${at || '-'}  ${q}${got[0] ? `  (first: ${got[0].title}, ${got[0].place})` : ''}`);
	}
	const recall = K.map((k) => `@${k} ${Math.round((100 * ranks.filter((r) => r && r <= k).length) / set.length)}%`).join('  ');
	const mrr = ranks.reduce((s, r) => s + (r ? 1 / r : 0), 0) / set.length;
	console.log(`${name.padEnd(8)} ${recall}  MRR ${mrr.toFixed(3)}  ${Math.round((Date.now() - started) / set.length)} ms each`);
	if (process.argv.includes('--misses')) console.log(misses.join('\n'));
}
index.close();
