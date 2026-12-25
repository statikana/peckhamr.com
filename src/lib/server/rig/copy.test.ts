import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cosmoRoom } from '../cosmo/room.ts';
import { applyMigrations, openSqlite } from '../platform/sqlite.ts';
import { FileStore } from '../platform/fileStore.ts';
import type { RigEntry } from '../node/rigFs.ts';
import { copyToCosmo, freeName, type CopyLine, type RigSource } from './copy.ts';

type Tree = { [name: string]: string | Tree | RigEntry['locked'] };
const TREE: Tree = { 'notes.txt': 'new', saves: { 'a.sav': 'AAAA', deep: { 'b.sav': 'BB' }, 'broken.sav': '!' } };

function at(path: string): string | Tree {
	return path.split('/').filter(Boolean).reduce<any>((t, k) => t[k], TREE);
}
const entry = (name: string, v: string | Tree): RigEntry => ({ name, type: typeof v === 'string' ? 'file' : 'dir', size: typeof v === 'string' ? v.length : 0, mtime: 1, mode: 0o644 });
const rig: RigSource = {
	info: async (p) => ({ real: p, entry: entry(p.split('/').pop()!, at(p)) }),
	list: async (p) => ({
		entries: [...Object.entries(at(p) as Tree).map(([n, v]) => entry(n, v as string)), { ...entry('.env', 'x'), locked: 'secret' }, { ...entry('lnk', 'x'), type: 'link' }],
		truncated: false
	}),
	async open(p) {
		if (at(p) === '!') throw new Error('unreadable');
		return new Blob([at(p) as string]).stream();
	}
};

test('copies a folder tree, keeps both of two files with one name, and skips what it must', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'rigcopy-'));
	const db = openSqlite(':memory:');
	applyMigrations(db, 'drive');
	await db.prepare("INSERT INTO drive_files (id, owner_id, name, r2_key, created_at, updated_at) VALUES ('old', 'me', 'Notes.txt', 'k', 1, 1)").run();
	const bucket = new FileStore(dir);
	try {
		const lines: CopyLine[] = [];
		for await (const l of copyToCosmo(db, bucket, 'me', rig, ['/notes.txt', '/saves'], '')) lines.push(l);
		assert.deepEqual(lines[0], { total: 4, bytes: 10 });
		const done = lines.at(-1) as Extract<CopyLine, { done: true }>;
		assert.deepEqual([done.copied, done.bytes], [3, 9]);
		assert.deepEqual(done.skipped.sort(), ['/saves/.env', '/saves/broken.sav', '/saves/deep/.env', '/saves/deep/lnk', '/saves/lnk']);

		const files = await db.prepare("SELECT f.name, f.size_bytes, f.r2_key, d.name AS folder FROM drive_files f LEFT JOIN drive_folders d ON d.id = f.folder_id WHERE f.id != 'old' ORDER BY f.name").all<{ name: string; size_bytes: number; r2_key: string; folder: string }>();
		assert.deepEqual(files.results.map((f) => [f.folder, f.name, f.size_bytes]), [['saves', 'a.sav', 4], ['deep', 'b.sav', 2], [null, 'notes (2).txt', 3]]);
		assert.equal(await (await bucket.get(files.results[0].r2_key))!.text(), 'AAAA');

		const gone: CopyLine[] = [];
		for await (const l of copyToCosmo(db, bucket, 'me', rig, ['/notes.txt'], 'fld_nope')) gone.push(l);
		assert.ok('error' in gone[0]);
		bucket.capacity = async () => ({ total: 100 * 1024 ** 3, free: 5 * 1024 ** 3 });
		const full: CopyLine[] = [];
		for await (const l of copyToCosmo(db, bucket, 'me', rig, ['/saves'], '')) full.push(l);
		assert.deepEqual(full, [{ error: 'Cosmo’s disk doesn’t have room for that' }]);
	} finally {
		bucket.close();
		await rm(dir, { recursive: true });
	}
});

test('room follows the disk, less a reserve', async () => {
	const GB = 1024 ** 3;
	const disk = (total: number, free: number) => cosmoRoom({ capacity: async () => ({ total, free }) });
	assert.equal(await disk(600 * GB, 500 * GB), 470 * GB);
	assert.equal(await disk(10 * GB, 5 * GB), 3 * GB);
	assert.equal(await disk(600 * GB, 20 * GB), 0);
});

test('freeName', () => {
	const taken = new Set(['a.txt', 'a (2).txt', '.env']);
	assert.equal(freeName('A.txt', taken), 'A (3).txt');
	assert.equal(freeName('.env', taken), '.env (2)');
	assert.equal(freeName('b', taken), 'b');
});
