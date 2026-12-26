import test from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { applyMigrations, openSqlite } from '../../src/lib/server/platform/sqlite.ts';
import {
	DAY_MS,
	backupDatabases,
	cleanupAuth,
	dumpDatabase,
	pruneBackups,
	runMaintenance,
	verifyBackups,
	gzip,
	sqlLiteral,
	type MaintenanceStore
} from './maintenance.ts';
import { purgeTrash, TRASH_RETENTION_MS } from '../../src/lib/server/cosmo/trash.ts';
import { BACKUP_PREFIX, LAST_RUN_KEY } from '../../src/lib/server/platform/backups.ts';
import { STALE_PENDING_MS } from '../../src/lib/server/cosmo/keys.ts';

function fakeStore() {
	const objects = new Map<string, Uint8Array | string>();
	const aborted: string[] = [];
	const bucket: MaintenanceStore = {
		async put(key, value) {
			objects.set(key, typeof value === 'string' ? value : new Uint8Array(value as ArrayBuffer));
		},
		async get(key) {
			const v = objects.get(key);
			if (v === undefined) return null;
			const bytes = typeof v === 'string' ? new TextEncoder().encode(v) : v;
			return { arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer };
		},
		async delete(keys) {
			for (const k of Array.isArray(keys) ? keys : [keys]) objects.delete(k);
		},
		async list(prefix) {
			return [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
		},
		async createMultipartUpload() {
			return { uploadId: 'x' };
		},
		resumeMultipartUpload(_key, uploadId) {
			return {
				async uploadPart() {
					return { partNumber: 1, etag: 'e' };
				},
				async complete() {},
				async abort() {
					aborted.push(uploadId);
				}
			};
		},
		async head() {
			return null;
		}
	};
	return { bucket, objects, aborted };
}

function driveDb() {
	const db = openSqlite(':memory:');
	applyMigrations(db, 'drive');
	return db;
}

async function addFolder(db: Database, id: string, parent: string, trashedAt: number) {
	await db
		.prepare(
			`INSERT INTO drive_folders (id, parent_id, owner_id, name, color, starred, trashed_at, created_at, updated_at)
			 VALUES (?, ?, 'owner', ?, '', 0, ?, 1, 1)`
		)
		.bind(id, parent, id, trashedAt)
		.run();
}

async function addFile(db: Database, id: string, folder: string, trashedAt: number) {
	await db
		.prepare(
			`INSERT INTO drive_files (id, folder_id, owner_id, name, mime_type, size_bytes, r2_key, trashed_at, created_at, updated_at)
			 VALUES (?, ?, 'owner', ?, 'text/plain', 1, ?, ?, 1, 1)`
		)
		.bind(id, folder, id, `drive/owner/${id}`, trashedAt)
		.run();
}

test('sqlLiteral escapes quotes, blobs and nulls', () => {
	assert.equal(sqlLiteral("it's"), "'it''s'");
	assert.equal(sqlLiteral(null), 'NULL');
	assert.equal(sqlLiteral(42), '42');
	assert.equal(sqlLiteral(new Uint8Array([0, 255])), "X'00ff'");
	assert.equal(sqlLiteral([1, 16]), "X'0110'");
});

test('dump restores into an empty database with identical rows', async () => {
	const db = driveDb();
	await addFolder(db, 'f1', '', 0);
	await addFile(db, "it's.txt", 'f1', 0);
	for (let i = 0; i < 7; i++) await addFile(db, `n${i}`, '', 0);
	const { sql, rows } = await dumpDatabase(db, 3); // small pages exercise pagination
	assert.equal(rows.drive_files, 8);
	assert.equal(rows.drive_folders, 1);
	assert.ok(sql.includes('CREATE INDEX'));

	const fresh = new DatabaseSync(':memory:');
	fresh.exec(sql);
	const a = await db.prepare('SELECT * FROM drive_files ORDER BY id').all();
	const b = fresh.prepare('SELECT * FROM drive_files ORDER BY id').all();
	assert.deepEqual(JSON.parse(JSON.stringify(b)), JSON.parse(JSON.stringify(a.results)));
	const names = fresh.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all();
	assert.ok(names.length > 0, 'indexes restored');
});

test('backups land under the day, gzipped, and old days are pruned', async () => {
	const { bucket, objects } = fakeStore();
	const db = driveDb();
	await addFile(db, 'a', '', 0);
	const now = Date.parse('2026-12-13T09:17:00Z');
	const done = await backupDatabases(bucket, { peckhamr_site: db }, now);
	const key = `${BACKUP_PREFIX}2026-12-13/peckhamr_site.sql.gz`;
	assert.ok(objects.has(key));
	assert.equal(done.peckhamr_site.rows > 0, true);
	const text = gunzipSync(objects.get(key) as Uint8Array).toString('utf8');
	assert.ok(text.includes(`INSERT INTO "drive_files"`));

	await bucket.put(`${BACKUP_PREFIX}2026-11-12/peckhamr_site.sql.gz`, 'old');
	await bucket.put(`${BACKUP_PREFIX}2026-11-13/peckhamr_site.sql.gz`, 'edge');
	await bucket.put('drive/owner/a', 'user file');
	const removed = await pruneBackups(bucket, now, 30);
	assert.deepEqual(removed, ['2026-11-12']);
	assert.ok(objects.has(`${BACKUP_PREFIX}2026-11-13/peckhamr_site.sql.gz`), '30 days back is kept');
	assert.ok(objects.has(key));
	assert.ok(objects.has('drive/owner/a'), 'never touches Drive files');
});

test('trash purge deletes only items trashed over 30 days ago', async () => {
	const { bucket, objects } = fakeStore();
	const db = driveDb();
	const now = 100 * DAY_MS;
	const old = now - TRASH_RETENTION_MS - 1;
	const recent = now - DAY_MS;
	await addFolder(db, 'oldF', '', old);
	await addFolder(db, 'child', 'oldF', old);
	await addFolder(db, 'restoredChild', 'oldF', 0);
	await addFile(db, 'oldFile', 'oldF', old);
	await addFile(db, 'restoredFile', 'oldF', 0); // restored on its own
	await addFile(db, 'recentFile', '', recent);
	await addFile(db, 'liveFile', '', 0);
	for (const id of ['oldFile', 'restoredFile', 'recentFile', 'liveFile']) objects.set(`drive/owner/${id}`, 'x');
	await db
		.prepare("INSERT INTO drive_keys (token, owner_id, target_type, target_id, can_view, created_at) VALUES ('s1', 'owner', 'file', 'oldFile', 'all', 1)")
		.run();

	const res = await purgeTrash(db, bucket, now, 1); // batch of 1 exercises the loop
	assert.deepEqual(res, { files: 1, folders: 2 });
	assert.ok(!objects.has('drive/owner/oldFile'));
	for (const id of ['restoredFile', 'recentFile', 'liveFile']) assert.ok(objects.has(`drive/owner/${id}`), id);
	const files = await db.prepare('SELECT id, folder_id FROM drive_files ORDER BY id').all<{ id: string; folder_id: string }>();
	assert.deepEqual(files.results, [
		{ id: 'liveFile', folder_id: '' },
		{ id: 'recentFile', folder_id: '' },
		{ id: 'restoredFile', folder_id: '' }
	]);
	const folders = await db.prepare('SELECT id, parent_id FROM drive_folders').all();
	assert.deepEqual(folders.results, [{ id: 'restoredChild', parent_id: '' }]);
	assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM drive_keys').first<{ n: number }>())?.n, 0, 'links to purged items go too');
});

test('expired auth rows are removed, live ones kept', async () => {
	const db = openSqlite(':memory:');
	applyMigrations(db, 'auth');
	const now = 10 * DAY_MS;
	const ins = (token: string, exp: number) =>
		db
			.prepare('INSERT INTO sessions (token, user_id, device_label, user_agent, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
			.bind(token, 'u', '', '', 1, 1, exp)
			.run();
	await ins('dead', now - 1);
	await ins('live', now + 1);
	const res = await cleanupAuth(db, now);
	assert.equal(res.sessions, 1);
	const left = await db.prepare('SELECT token FROM sessions').all<{ token: string }>();
	assert.deepEqual(left.results, [{ token: 'live' }]);
});

test('a guest goes once its last sign-in has, and no one else does', async () => {
	const db = openSqlite(':memory:');
	applyMigrations(db, 'auth');
	const now = 30 * DAY_MS;
	const user = (id: string, role: string, seen: number) =>
		db.prepare('INSERT INTO users (id, role, username, created_at, last_login_at) VALUES (?, ?, ?, 1, ?)').bind(id, role, id, seen).run();
	await user('old_guest', 'guest', now - 8 * DAY_MS);
	await user('playing_guest', 'guest', now - 8 * DAY_MS);
	await user('new_guest', 'guest', now - DAY_MS);
	await user('friend', 'user', now - 20 * DAY_MS);
	await db.prepare("INSERT INTO sessions (token, user_id, created_at, last_seen_at, expires_at) VALUES ('t', 'playing_guest', 1, 1, ?)").bind(now + DAY_MS).run();
	const res = await cleanupAuth(db, now);
	assert.equal(res.guests, 1);
	const left = await db.prepare('SELECT id FROM users ORDER BY id').all<{ id: string }>();
	assert.deepEqual(left.results.map((r) => r.id), ['friend', 'new_guest', 'playing_guest']);
});

test('runMaintenance runs every step and records the outcome', async () => {
	const { bucket, objects, aborted } = fakeStore();
	const drive = driveDb();
	applyMigrations(drive, 'auth');
	const now = Date.parse('2026-12-13T09:17:00Z');
	await drive
		.prepare(
			`INSERT INTO drive_upload_pending (file_id, token, owner_id, r2_key, upload_id, name, mime_type, size_bytes, uploader, created_at)
			 VALUES ('p1', 't', 'owner', 'k', 'up-stale', 'a', 'x', 1, '', ?)`
		)
		.bind(now - STALE_PENDING_MS - 1)
		.run();

	const results = await runMaintenance(
		{ site: drive, files: bucket },
		now
	);
	assert.deepEqual(
		results.map((r) => [r.step, r.ok]),
		[
			['backup', true],
			['verify_backup', true],
			['prune_backups', true],
			['purge_trash', true],
			['stale_uploads', true],
			['old_studio_jobs', true],
			['stale_key_records', true],
			['old_readings', true],
			['expired_auth', true]
		]
	);
	for (const name of ['peckhamr_site'])
		assert.ok(objects.has(`${BACKUP_PREFIX}2026-12-13/${name}.sql.gz`), name);
	assert.deepEqual(aborted, ['up-stale']);
	assert.ok(String(objects.get(LAST_RUN_KEY)).includes('"ran_at"'));
});

test('a failing backup skips pruning but still runs cleanup', async () => {
	const { bucket } = fakeStore();
	bucket.put = async () => {
		throw new Error('the disk is full');
	};
	const drive = driveDb();
	applyMigrations(drive, 'auth');
	const results = await runMaintenance({ site: drive, files: bucket }, Date.now());
	assert.equal(results[0].ok, false);
	assert.ok(!results.some((r) => r.step === 'prune_backups'));
	assert.ok(results.find((r) => r.step === 'expired_auth')?.ok);
});

test('verify_backup restores the day\'s dumps and catches broken ones', async () => {
	const { bucket } = fakeStore();
	const db = driveDb();
	await addFile(db, 'a', '', 0);
	const now = Date.parse('2026-12-13T09:17:00Z');
	const done = await backupDatabases(bucket, { peckhamr_site: db }, now);
	const ok = await verifyBackups(bucket, now);
	assert.equal(ok.peckhamr_site.rows, done.peckhamr_site.rows);
	assert.ok(ok.peckhamr_site.tables > 0);

	await assert.rejects(verifyBackups(bucket, Date.parse('2026-12-14T09:17:00Z')), /no backups/);

	const key = `${BACKUP_PREFIX}2026-12-13/peckhamr_site.sql.gz`;
	await bucket.put(key, await gzip('-- peckhamr backup: rows=5 tables=1\nCREATE TABLE t (a);\nINSERT INTO t VALUES (1);'));
	await assert.rejects(verifyBackups(bucket, now), /restored 1 rows, the backup recorded 5/);

	await bucket.put(key, await gzip('CREATE TABLE t (a;'));
	await assert.rejects(verifyBackups(bucket, now));
});

test('old backups are kept when today\'s don\'t verify', async () => {
	const { bucket, objects } = fakeStore();
	const drive = driveDb();
	applyMigrations(drive, 'auth');
	const now = Date.parse('2026-12-13T09:17:00Z');
	await bucket.put(`${BACKUP_PREFIX}2026-10-01/peckhamr_site.sql.gz`, 'old');
	// A stray broken file in today's folder makes verification fail.
	await bucket.put(`${BACKUP_PREFIX}2026-12-13/zz_broken.sql.gz`, await gzip('not sql at all'));
	const results = await runMaintenance({ site: drive, files: bucket }, now);
	assert.equal(results.find((r) => r.step === 'verify_backup')?.ok, false);
	assert.ok(!results.some((r) => r.step === 'prune_backups'));
	assert.ok(objects.has(`${BACKUP_PREFIX}2026-10-01/peckhamr_site.sql.gz`));
});

test('text with NUL characters survives a dump and restore', async () => {
	const db = openSqlite(':memory:');
	await db.prepare('CREATE TABLE t (id INTEGER PRIMARY KEY, body TEXT)').run();
	const tricky = "page one\u0000page two, it's 'quoted' é";
	await db.prepare('INSERT INTO t (id, body) VALUES (1, ?)').bind(tricky).run();
	const { sql } = await dumpDatabase(db);
	const fresh = new DatabaseSync(':memory:');
	fresh.exec(sql);
	const row = fresh.prepare('SELECT body, typeof(body) AS type FROM t WHERE id = 1').get() as { body: string; type: string };
	assert.equal(row.type, 'text');
	assert.equal(row.body, tricky);
	assert.equal(sqlLiteral('plain'), "'plain'");
});
