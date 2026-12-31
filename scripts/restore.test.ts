/**
 * What scripts/restore.sh does on the rig, tried on made-up databases here: `systemctl` and `curl` are
 * stand-ins that say yes when the database has the table the "service" needs.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const missing = spawnSync('sqlite3', ['--version']).error ? 'needs sqlite3' : false;
const script = readFileSync(new URL('./restore.sh', import.meta.url), 'utf8');
const onRig = script.match(/<<'RIG'\n(.*?)\nRIG\n/s)![1];

const make = (path: string, table: string, rows: number) => {
	const db = new DatabaseSync(path);
	db.exec(`CREATE TABLE ${table} (n)`);
	for (let i = 0; i < rows; i++) db.exec(`INSERT INTO ${table} VALUES (${i})`);
	db.close();
};

function restore(table: string) {
	const dir = mkdtempSync(join(tmpdir(), 'restore-'));
	make(join(dir, 'live.sqlite'), 'users', 1);
	execFileSync('touch', [join(dir, 'live.sqlite-wal')]);
	make(join(dir, 'new.sqlite'), table, 3);
	const run = spawnSync('bash', ['-s'], {
		encoding: 'utf8',
		input: `${onRig}
kept=${dir}/kept tries=1
sleep() { :; }
systemctl() { echo "$1" >>${dir}/calls; }
curl() { sqlite3 -readonly ${dir}/live.sqlite 'SELECT n FROM users' >/dev/null; }
compare ${dir}/new.sqlite ${dir}/live.sqlite
swap ${dir}/new.sqlite ${dir}/live.sqlite site "$(id -un)" http://x/`
	});
	const db = new DatabaseSync(join(dir, 'live.sqlite'), { readOnly: true });
	const rows = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
	db.close();
	const kept = readdirSync(join(dir, 'kept')).flatMap((d) => readdirSync(join(dir, 'kept', d)));
	const calls = readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n');
	const live = readdirSync(dir).filter((f) => f.startsWith('live'));
	rmSync(dir, { recursive: true });
	return { code: run.status, out: run.stdout, err: run.stderr, rows, kept: kept.sort(), calls, live };
}

test('a database is put back, and what was there is kept', { skip: missing }, () => {
	const r = restore('users');
	assert.deepEqual([r.code, r.rows, r.calls, r.live], [0, 3, ['stop', 'start'], ['live.sqlite']], r.err);
	assert.deepEqual(r.kept, ['live.sqlite', 'live.sqlite-wal']);
	assert.match(r.out, /users +3 in the copy, +1 live/);
});

test('one the service won’t start on goes away again by itself', { skip: missing }, () => {
	const r = restore('something_else');
	assert.deepEqual([r.code, r.rows, r.calls], [1, 1, ['stop', 'start', 'stop', 'start']], r.err);
	assert.match(r.err, /the one from before is back/);
});
