import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from '../../../routes/notes/+page.server.ts';
import { GET } from '../../../routes/notes/api/+server.ts';
import { addOwnerToken } from '../auth/testToken.ts';
import { replaceServices } from '../platform/services.ts';
import { openSqlite } from '../platform/sqlite.ts';
import { noteSource, replacePassages } from '../search/store.ts';

test('strangers get published notes only, by every way in; Ryan gets all of them', async (t) => {
	const site = openSqlite(':memory:', { migrate: ['auth', 'drive'] });
	const index = openSqlite(':memory:', { migrate: ['index'] });
	replaceServices({ site, index });
	t.after(() => (replaceServices(null), site.close(), index.close()));
	const key = await addOwnerToken(site, 'pk_owner_key_for_tests');
	for (const [path, published] of [['stats/mine.md', ''], ['stats/out.md', '2026-01-02'], ['stats/later.md', '2999-01-01']]) {
		await index.prepare("INSERT INTO notes (path, course, title, content, sha256, updated_at, published) VALUES (?, 'stats', ?, 'bayes', 'x', 1, ?)").bind(path, path, published).run();
		await index.prepare("INSERT INTO note_assets (path, mime_type, sha256, r2_key, updated_at, published) VALUES (?, 'image/png', 'x', '', 1, ?)").bind(path.replace('.md', '.png'), published).run();
		await index.batch(await replacePassages(index, noteSource(path), [{ kind: 'note', title: path, course: 'stats', place: '', at: 0, body: 'bayes' }]));
	}
	const ask = async (query: string, headers: Record<string, string> = {}) => {
		const url = new URL(`https://peckhamr.com/notes/api?${query}`);
		const res = await (GET as (e: unknown) => Promise<Response>)({ url, request: new Request(url, { headers }) });
		return { status: res.status, body: (await res.json()) as any };
	};
	const mine = { 'X-Auth-Key': key };
	const paths = (list: Array<{ path: string }>) => list.map((n) => n.path).sort();
	assert.deepEqual(paths((await ask('action=tree')).body.notes), ['stats/out.md']);
	assert.deepEqual((await ask('action=tree', mine)).body.notes.map((n: any) => [n.path, n.public]), [['stats/later.md', false], ['stats/mine.md', false], ['stats/out.md', true]]);
	assert.deepEqual([paths((await ask('action=search&q=bayes')).body.hits), (await ask('action=search&q=bayes', mine)).body.hits.length], [['stats/out.md'], 3]);
	for (const [name, seen] of [['mine', 404], ['out', 200], ['later', 404]] as const) {
		assert.equal((await ask(`action=note&path=stats/${name}.md`)).status, seen, name);
		assert.equal((await ask(`action=note&path=stats/${name}.md`, mine)).status, 200);
		const page = (headers: Record<string, string> = {}) => (load as (e: unknown) => Promise<unknown>)({ url: new URL(`https://peckhamr.com/notes/?note=stats/${name}.md`), request: new Request('https://peckhamr.com/', { headers }), setHeaders() {} });
		if (seen === 404) await assert.rejects(page(), (e: any) => e.status === 404);
		else await page();
		await page(mine);
	}
	// No vault here, so a picture that may be seen is "not found" on disk: the same answer, which is the point.
	assert.equal((await ask('action=asset&path=stats/mine.png')).status, 404);
	for (const a of ['uploads', 'overview', 'upload&id=x']) assert.equal((await ask(`action=${a}`)).status, 401);
});
