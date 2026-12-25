import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { OWNER_USER_ID } from '../auth/owner.ts';
import { CosmoStore, CosmoTree } from '../cosmo/tree.ts';
import { sha256Hex } from '../platform/crypto.ts';
import { replaceServices } from '../platform/services.ts';
import { openSqlite } from '../platform/sqlite.ts';
import { pageOf, picture, post, posts, toEdit } from './posts.ts';

test('what everyone sees of the Blog folder, and what only the owner does', async (t) => {
	const dir = mkdtempSync(join(tmpdir(), 'blog-'));
	const root = join(dir, 'cosmo');
	const site = openSqlite(':memory:', { migrate: ['auth', 'drive'] });
	const files = new CosmoStore(join(dir, 'files'), root);
	const cosmo = new CosmoTree(root, site, files, OWNER_USER_ID);
	replaceServices({ site, files, cosmo });
	t.after(() => {
		replaceServices(null);
		site.close();
		rmSync(dir, { recursive: true });
	});
	await cosmo.sync();
	assert.deepEqual(await posts(true), [], 'no folder yet');

	const put = (path: string, text: string) => writeFileSync(join(root, path), text);
	for (const d of ['Blog', 'Private', 'Private/Blog']) mkdirSync(join(root, d));
	put('Blog/First flight.md', '---\ntitle: It flew\npublished: 2026-01-02\nabout: [m-ast]\n---\nLook: ![](drone.jpg)');
	put('Blog/Idea.md', '---\nabout: [m-ast]\n---\n![](secret.jpg)');
	put('Blog/No properties.md', 'Not meant for anyone');
	put('Blog/Later.md', '---\npublished: 2999-01-01\n---\n');
	put('Blog/M-AST drone.md', '---\npublished: 2026-01-01\npage: m-ast\n---\nWhat I learned');
	put('Private/Diary.md', '---\npublished: 2026-01-01\n---\n');
	put('Private/Blog/Diary.md', '---\npublished: 2026-01-01\n---\n');
	for (const p of ['Blog/drone.jpg', 'Blog/secret.jpg', 'Blog/page.html', 'Private/drone.png']) put(p, 'x');

	assert.deepEqual((await posts(true)).map((p) => p.slug), ['later', 'idea', 'no-properties', 'first-flight']);
	assert.deepEqual((await posts(false)).map((p) => [p.slug, p.title]), [['first-flight', 'It flew']]);
	assert.deepEqual([(await posts(false, 'm-ast')).length, (await posts(true, 'm-ast')).length, (await posts(false, 'dlm')).length], [1, 2, 0]);
	assert.deepEqual([await post('idea', false), (await post('idea', true))?.title], [null, 'Idea']);
	assert.deepEqual([(await pageOf('m-ast', false))?.body, await post('m-ast-drone', true), await pageOf('dlm', true)], ['What I learned', null, null]);

	const see = async (name: string, owner: boolean) => (await picture(name, owner, new Request('https://peckhamr.com/')))?.headers.get('content-type') ?? null;
	assert.deepEqual([await see('drone.jpg', false), await see('secret.jpg', false), await see('secret.jpg', true)], ['image/jpeg', null, 'image/jpeg']);
	assert.deepEqual([await see('page.html', true), await see('drone.png', true), await see('%.jpg', true)], [null, null, null]);

	// Changed on disk: seen at once, and the hash is that of the file as it is.
	const text = '---\ntitle: It crashed\npublished: 2026-01-02\n---\nOh no';
	put('Blog/First flight.md', text);
	const [first] = await posts(false);
	assert.equal(first.title, 'It crashed');
	const edit = await toEdit((await post('first-flight', false))!.id);
	assert.deepEqual([edit?.sha, edit?.body], [await sha256Hex(text), 'Oh no']);
	assert.equal(await toEdit((await site.prepare("SELECT id FROM drive_files WHERE name = 'Diary.md'").first<{ id: string }>())!.id), null);
});
