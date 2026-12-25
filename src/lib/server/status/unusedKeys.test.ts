import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openSqlite } from '../platform/sqlite.ts';
import { readUnusedKeys, UNUSED_MS } from './status.ts';

test('keys nobody has used for a month are listed; used, new and ended ones are not', async () => {
	const db = openSqlite(':memory:', { migrate: ['auth', 'drive'] });
	const now = 100 * UNUSED_MS;
	const old = now - UNUSED_MS - 1;
	const token = (id: string, created: number, used: number) =>
		db.prepare("INSERT INTO api_tokens (id, user_id, name, token_hash, prefix, scopes, created_at, last_used_at) VALUES (?, 'u', ?, ?, 'pk_', 'drive', ?, ?)").bind(id, id, id, created, used).run();
	const link = (label: string, created: number, used: number, expires = 0) =>
		db
			.prepare("INSERT INTO drive_keys (token, owner_id, target_type, target_id, label, created_at, updated_at, last_used_at, expires_at) VALUES (?, 'u', 'folder', '', ?, ?, ?, ?, ?)")
			.bind(label, label, created, created, used, expires)
			.run();
	await token('never used', old, 0);
	await token('used today', old, now - 1000);
	await token('made yesterday', now - 1000, 0);
	await link('stale link', old, old);
	await link('ended link', old, 0, now - 1);
	await link('busy link', old, now - 1000);
	const got = await readUnusedKeys(db, now);
	assert.deepEqual(got.map((k) => `${k.kind}: ${k.name}`), ['token: never used', 'link: stale link']);
	db.close();
});
