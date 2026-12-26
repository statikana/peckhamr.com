import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { OWNER_USER_ID } from '../auth/owner.ts';
import { CosmoStore, CosmoTree } from '../cosmo/tree.ts';
import { NotesIndex } from '../notes/vaultIndex.ts';
import { replaceServices } from '../platform/services.ts';
import { openSqlite } from '../platform/sqlite.ts';
import { publish } from './publish.ts';

test('only what is published gets in, and what is taken back goes', async (t) => {
	const dir = mkdtempSync(join(tmpdir(), 'publish-'));
	const site = openSqlite(':memory:', { migrate: ['auth', 'drive'] });
	const index = openSqlite(':memory:', { migrate: ['index'] });
	const files = new CosmoStore(join(dir, 'files'), join(dir, 'cosmo'));
	const cosmo = new CosmoTree(join(dir, 'cosmo'), site, files, OWNER_USER_ID);
	replaceServices({ site, index, files, cosmo });
	t.after(() => (replaceServices(null), site.close(), index.close(), rmSync(dir, { recursive: true })));
	const put = (path: string, text: string) => (mkdirSync(join(dir, path, '..'), { recursive: true }), writeFileSync(join(dir, path), text));

	await cosmo.sync();
	const post = (day: string, text: string) => `---\npublished: ${day}\n---\n${text}`;
	put('cosmo/Blog/Out.md', post('2026-01-02', '![](seen.png)'));
	put('cosmo/Blog/Draft.md', '![](secret.png)');
	put('cosmo/Blog/Later.md', post('2999-01-01', '![](later.png)'));
	for (const p of ['seen', 'secret', 'later']) put(`cosmo/Blog/${p}.png`, p);
	put('cosmo/Taxes.md', post('2026-01-02', 'not in the Blog folder'));
	put('vault/classes/stats/mine.md', '![[mine.png]]');
	put('vault/classes/stats/out.md', post('2026-01-02', '![[seen.png]] ![[../../Lecture Data/slide.png]]'));
	put('vault/classes/stats/later.md', post('2999-01-01', 'soon'));
	for (const p of ['mine', 'seen']) put(`vault/classes/stats/${p}.png`, p);
	const notes = new NotesIndex(index, join(dir, 'vault'));

	const out = join(dir, 'public');
	const there = () =>
		(readdirSync(out, { recursive: true }) as string[]).filter((p) => statSync(join(out, p)).isFile() && p !== 'cosmo/.cosmo').sort();
	const step = async (today = '2026-06-01') => (await cosmo.sync(), await notes.sync(), await publish(out, notes, today));

	await step();
	const first = there();
	assert.deepEqual(first.filter((p) => !p.includes('Lecture')), ['cosmo/Blog/Out.md', 'cosmo/Blog/seen.png', 'vault/classes/stats/out.md', 'vault/classes/stats/seen.png']);
	assert.equal(await step(), 0, 'nothing new, nothing written');

	// A version that's held back leaves the last good one in place.
	put('vault/classes/stats/out.md', '---\npublished: 2026-01-02\nnote_check: held\n---\nHalf a sentence');
	await step();
	assert.match(readFileSync(join(out, 'vault/classes/stats/out.md'), 'utf8'), /seen\.png/);

	// Put there by somebody else: gone with the next run.
	put('public/cosmo/Blog/planted.md', post('2026-01-02', 'hi'));
	put('public/vault/classes/x/y.md', 'hi');
	put('cosmo/Blog/Out.md', '![](seen.png)');
	put('vault/classes/stats/out.md', 'Mine again. ![[seen.png]]');
	await step();
	assert.deepEqual(there(), []);

	// The public site takes "no notes" for an answer; the private one takes it for a missing disk.
	const theirs = openSqlite(':memory:', { migrate: ['index'] });
	t.after(() => theirs.close());
	put('public/vault/classes/stats/out.md', post('2026-01-02', 'x'));
	const reads = new NotesIndex(theirs, join(out, 'vault'), true);
	await reads.sync();
	await publish(out, notes, '2026-06-01');
	await reads.sync();
	assert.equal((await theirs.prepare('SELECT COUNT(*) AS n FROM notes').first<{ n: number }>())!.n, 0);
});
