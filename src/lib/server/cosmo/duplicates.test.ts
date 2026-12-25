import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openSqlite } from '../platform/sqlite.ts';
import { findDuplicates, keepDuplicates, syncHashes, twinsOf } from './duplicates.ts';

test('the same file twice is found, unless someone wants both', async (t) => {
	const root = mkdtempSync(join(tmpdir(), 'twice-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const site = openSqlite(':memory:', { migrate: ['drive'] });
	const index = openSqlite(':memory:', { migrate: ['index'] });
	const tree = { abs: (rel: string) => join(root, rel) };
	const file = async (id: string, text: string, updated = 1, folder = '') => {
		writeFileSync(join(root, id), text);
		await site.prepare("INSERT OR REPLACE INTO drive_files (id, folder_id, owner_id, name, mime_type, size_bytes, r2_key, created_at, updated_at) VALUES (?, ?, 'me', ?, '', ?, ?, 1, ?)").bind(id, folder, `${id}.pdf`, text.length, `cosmo:${id}`, updated).run();
	};
	const [a, b, c] = ['a', 'b', 'c'].map((x) => x.repeat(30_000));
	await file('one', a);
	await file('two', a, 1, 'studio');
	await file('other', b); // the same size, other contents
	await file('alone', `${c}!`);
	await file('small', 'tiny');
	await file('small2', 'tiny');

	assert.deepEqual(await syncHashes(site, index, tree), { read: 3, left: 0 }, 'only files that share their size, and not the small ones');
	assert.deepEqual(await syncHashes(site, index, tree), { read: 0, left: 0 }, 'once is enough');
	const [d, ...rest] = await findDuplicates(site, index);
	assert.deepEqual([d.size_bytes, d.files.map((f) => f.id).sort(), rest.length], [30_000, ['one', 'two'], 0]);
	assert.deepEqual(twinsOf([d], ['one', 'other']), { one: [{ id: 'two', name: 'two.pdf', folder_id: 'studio' }] });

	await file('two', b, 2, 'studio');
	assert.deepEqual(await findDuplicates(site, index), [], 'changed, and not read again yet');
	await syncHashes(site, index, tree);
	assert.deepEqual((await findDuplicates(site, index)).map((x) => x.files.map((f) => f.id).sort()), [['other', 'two']]);

	assert.equal(await keepDuplicates(site, index, 'two', 5), true);
	assert.deepEqual(await findDuplicates(site, index), []);
	await file('three', a);
	await syncHashes(site, index, tree);
	assert.equal((await findDuplicates(site, index)).length, 1, 'other sets still show');
	await site.prepare("UPDATE drive_files SET trashed_at = 9 WHERE id = 'three'").run();
	assert.deepEqual(await findDuplicates(site, index), [], 'what is in the trash is no copy');
	await syncHashes(site, index, tree);
	assert.equal((await index.prepare("SELECT COUNT(*) AS n FROM file_hashes WHERE file_id = 'three'").first<{ n: number }>())!.n, 0, 'and nothing is kept of files that no longer matter');
});
