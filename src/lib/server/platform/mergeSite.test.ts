import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { mergeIntoSite, takeNotesData } from './mergeSite.ts';
import { applyMigrations, openSqlite } from './sqlite.ts';

function withDir(fn: (dir: string) => void | Promise<void>) {
	return async () => {
		const dir = mkdtempSync(join(tmpdir(), 'merge-site-'));
		try {
			await fn(dir);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	};
}

/** auth.sqlite and drive.sqlite as they are on the rig: fully migrated, with some rows. */
async function oldDatabases(dir: string) {
	const auth = openSqlite(join(dir, 'auth.sqlite'), { migrate: ['auth'] });
	await auth.prepare("INSERT INTO users (id, role, username, created_at, last_login_at) VALUES ('u1', 'owner', 'r', 1, 1)").run();
	await auth.prepare("INSERT INTO sessions (token, user_id, created_at, last_seen_at, expires_at) VALUES ('t1', 'u1', 1, 1, 2)").run();
	auth.sqlite.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO d1_migrations (name) VALUES (\'0001\')');
	auth.close();
	const drive = openSqlite(join(dir, 'drive.sqlite'), { migrate: ['drive'] });
	drive.sqlite.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT)');
	await drive.prepare("INSERT INTO drive_folders (id, owner_id, parent_id, name, created_at, updated_at) VALUES ('f1', 'u1', '', 'Homelab', 1, 1)").run();
	drive.close();
}

test('builds site.sqlite from auth.sqlite and drive.sqlite, rows and migration records included', withDir(async (dir) => {
	await oldDatabases(dir);
	const before = { auth: statSync(join(dir, 'auth.sqlite')).mtimeMs, drive: statSync(join(dir, 'drive.sqlite')).mtimeMs };
	assert.equal(mergeIntoSite(dir), true);

	const site = openSqlite(join(dir, 'site.sqlite'));
	assert.equal((await site.prepare('SELECT username FROM users').first<{ username: string }>())?.username, 'r');
	assert.equal((await site.prepare('SELECT COUNT(*) AS n FROM sessions').first<{ n: number }>())?.n, 1);
	assert.equal((await site.prepare('SELECT name FROM drive_folders').first<{ name: string }>())?.name, 'Homelab');
	// Both domains are recorded as applied, so opening it migrates nothing.
	assert.deepEqual(applyMigrations(site, 'auth'), []);
	assert.deepEqual(applyMigrations(site, 'drive'), []);
	const indexes = site.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL").all().length;
	const fresh = openSqlite(':memory:', { migrate: ['auth', 'drive'] });
	assert.equal(indexes, fresh.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL").all().length, 'every index came along');
	fresh.close();
	site.close();

	assert.equal(statSync(join(dir, 'auth.sqlite')).mtimeMs, before.auth, 'the old files are left alone');
	assert.equal(statSync(join(dir, 'drive.sqlite')).mtimeMs, before.drive);
	const left = openSqlite(join(dir, 'site.sqlite'));
	assert.equal(left.sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'd1_migrations'").get()!.n, 0, 'Cloudflare\'s migration table is left out');
	left.close();
	assert.equal(mergeIntoSite(dir), false, 'only once');
	assert.ok(!existsSync(join(dir, 'site.sqlite.new')));
}));

test('a fresh install has nothing to merge', withDir((dir) => {
	assert.equal(mergeIntoSite(dir), false);
	assert.ok(!existsSync(join(dir, 'site.sqlite')));
}));

test('a failed merge leaves no site.sqlite behind, and says why', withDir(async (dir) => {
	await oldDatabases(dir);
	const auth = new DatabaseSync(join(dir, 'auth.sqlite'));
	auth.exec('CREATE TABLE drive_folders (x)'); // the same name in both
	auth.close();
	assert.throws(() => mergeIntoSite(dir), /both databases have table drive_folders/);
	assert.ok(!existsSync(join(dir, 'site.sqlite')));
	assert.ok(!existsSync(join(dir, 'site.sqlite.new')));
}));

test('photos of pages and course plans move from notes.sqlite into site.sqlite, once', withDir(async (dir) => {
	const notes = new DatabaseSync(join(dir, 'notes.sqlite'));
	notes.exec(`CREATE TABLE note_uploads (id TEXT PRIMARY KEY, filename TEXT NOT NULL, mime_type TEXT NOT NULL, r2_key TEXT NOT NULL, voice_r2_key TEXT DEFAULT '', course_hint TEXT DEFAULT 'auto', auto_route INTEGER DEFAULT 1, note_text TEXT DEFAULT '', size_bytes INTEGER DEFAULT 0, status TEXT NOT NULL DEFAULT 'queued', routed_to TEXT DEFAULT '', badge TEXT DEFAULT '', summary TEXT DEFAULT '', created_at INTEGER NOT NULL, synced_at INTEGER DEFAULT 0);
		CREATE TABLE course_user_plans (user_id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT 'My Course Plan', plan_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
		INSERT INTO note_uploads (id, filename, mime_type, r2_key, status, created_at) VALUES ('nup_1', 'IMG.jpg', 'image/jpeg', 'note-uploads/nup_1/file', 'waiting', 1);
		INSERT INTO course_user_plans (user_id, plan_json, created_at, updated_at) VALUES ('usr_owner_ryan', '{}', 1, 1);`);
	notes.close();
	const site = openSqlite(join(dir, 'site.sqlite'), { migrate: ['auth', 'drive'] });
	assert.equal(takeNotesData(site.sqlite, dir), true);
	assert.equal((await site.prepare('SELECT status FROM note_uploads').first<{ status: string }>())?.status, 'waiting');
	assert.equal((await site.prepare('SELECT COUNT(*) AS n FROM course_user_plans').first<{ n: number }>())?.n, 1);
	assert.equal(takeNotesData(site.sqlite, dir), false, 'only once');
	site.close();
}));
