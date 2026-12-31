import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { FileStore } from './fileStore.ts';
import { streamFile } from './streamFile.ts';

function withStore(fn: (b: FileStore, dir: string) => Promise<void>) {
	return async () => {
		const dir = mkdtempSync(join(tmpdir(), 'filestore-'));
		try {
			await fn(new FileStore(dir), dir);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	};
}

test('put, head, get, ranges and delete: files at their keys', withStore(async (b, dir) => {
	await b.put('a/b.txt', 'hello world');
	assert.equal(readFileSync(join(dir, 'a/b.txt'), 'utf8'), 'hello world');
	const head = await b.head('a/b.txt');
	assert.equal(head?.size, 11);
	assert.ok(head?.etag);

	const obj = await b.get('a/b.txt');
	assert.equal(await obj?.text(), 'hello world');
	const part = await b.get('a/b.txt', { range: { offset: 6, length: 5 } });
	assert.equal(await new Response(part!.body).text(), 'world');
	assert.deepEqual(part?.range, { offset: 6, length: 5 });
	assert.equal(await (await b.get('a/b.txt', { range: { suffix: 3 } }))?.text(), 'rld');
	assert.equal(await (await b.get('a/b.txt', { range: new Headers({ range: 'bytes=0-4' }) }))?.text(), 'hello');

	await b.put('a/b.txt', new TextEncoder().encode('replaced'));
	assert.equal(await (await b.get('a/b.txt'))?.text(), 'replaced');
	await b.delete(['a/b.txt', 'missing']);
	assert.equal(await b.get('a/b.txt'), null);
	assert.equal(await b.head('a/b.txt'), null);
	assert.ok(!existsSync(join(dir, 'a')), 'empty folders go too');
	assert.deepEqual(readdirSync(join(dir, '.incoming')), []);
}));

test('streams, empty files and copies', withStore(async (b, dir) => {
	await b.put('s', new Blob(['from ', 'a blob']).stream());
	assert.equal(await (await b.get('s'))?.text(), 'from a blob');
	await b.put('e', null);
	assert.equal((await b.head('e'))?.size, 0);
	assert.equal(await (await b.get('e'))?.text(), '');
	await b.putFile('copy/of/s', join(dir, 's'));
	assert.equal(await (await b.get('copy/of/s'))?.text(), 'from a blob');
}));

test('keys must stay inside the store', withStore(async (b) => {
	for (const key of ['', '/abs', 'a/../b', '../out', 'a//b', '.incoming/x', 'a/.hidden', 'a/']) {
		await assert.rejects(b.put(key, 'x'), /Not a file key/, key);
	}
	await b.put('Lecture Data/german/Druids & Celtic Religion/slide_01.png', 'ok');
}));

test('list: every key under a prefix, sorted, without the store\'s own folders', withStore(async (b) => {
	for (const k of ['backups/2026-01-02/a.sql.gz', 'backups/2026-01-01/a.sql.gz', 'backups/last-run.json', 'files/1', 'files/2', 'filesystem']) {
		await b.put(k, k);
	}
	await b.createMultipartUpload('files/3', { partBytes: 4 });
	assert.deepEqual(await b.list('backups/'), ['backups/2026-01-01/a.sql.gz', 'backups/2026-01-02/a.sql.gz', 'backups/last-run.json']);
	assert.deepEqual(await b.list('files/'), ['files/1', 'files/2']);
	assert.deepEqual(await b.list('files'), ['files/1', 'files/2', 'filesystem']);
	assert.deepEqual(await b.list('backups/2026-01-01/'), ['backups/2026-01-01/a.sql.gz']);
	assert.deepEqual(await b.list('nothing/'), []);
	assert.equal((await b.list()).length, 6);
}));

test('upload in parts: any order, sent twice, nothing missing, resumed and aborted', withStore(async (b, dir) => {
	const buf = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
	const up = await b.createMultipartUpload('big/video.mp4', { partBytes: 4 });
	const again = b.resumeMultipartUpload('big/video.mp4', up.uploadId);
	const [p3, p1] = await Promise.all([again.uploadPart(3, buf('cc')), again.uploadPart(1, buf('aaaa'))]);
	assert.deepEqual(await b.resumeMultipartUpload('big/video.mp4', up.uploadId).parts(), [p1, p3], 'what’s here already');
	await assert.rejects(again.complete([p1, { partNumber: 2, etag: 'x' }, p3]), /Part 2 was not uploaded/);
	await again.uploadPart(2, buf('xxxx'));
	const p2 = await again.uploadPart(2, buf('bbbb'));
	await assert.rejects(again.uploadPart(4, buf('too long')), /no longer than/);
	await assert.rejects(again.complete([p1, { ...p2, etag: p1.etag }, p3]), /does not match/);
	await assert.rejects(b.resumeMultipartUpload('other/key', up.uploadId).uploadPart(1, buf('a')), /does not exist/);
	await assert.rejects(b.resumeMultipartUpload('big/video.mp4', '../escape').uploadPart(1, buf('a')), /does not exist/);
	const done = await again.complete([p1, p2, p3]);
	assert.equal(done.size, 10);
	assert.equal(await (await b.get('big/video.mp4'))?.text(), 'aaaabbbbcc');
	await assert.rejects(again.uploadPart(1, buf('a')), /does not exist/);
	assert.deepEqual(readdirSync(join(dir, '.parts')), []);

	const gone = await b.createMultipartUpload('gone', { partBytes: 4 });
	const g1 = await gone.uploadPart(1, buf('x'));
	await gone.abort();
	await assert.rejects(b.resumeMultipartUpload('gone', gone.uploadId).complete([g1]));
	await assert.rejects(b.resumeMultipartUpload('gone', gone.uploadId).parts(), /does not exist/);
	assert.equal(await b.head('gone'), null);
}));

/** A store in the layout used until 2026-12-24: hashed names, listed in index.sqlite. */
function oldLayout(dir: string, files: Record<string, string>, missing: string[] = []) {
	const db = new DatabaseSync(join(dir, 'index.sqlite'));
	db.exec('CREATE TABLE objects (key TEXT PRIMARY KEY, size INTEGER, etag TEXT, uploaded INTEGER, http_metadata TEXT, custom_metadata TEXT); CREATE TABLE uploads (upload_id TEXT PRIMARY KEY, key TEXT, http_metadata TEXT, custom_metadata TEXT, created INTEGER)');
	for (const [key, text] of Object.entries(files)) {
		db.prepare('INSERT INTO objects VALUES (?, ?, ?, 0, NULL, NULL)').run(key, text.length, 'e');
		if (missing.includes(key)) continue;
		const h = createHash('sha256').update(key).digest('hex');
		mkdirSync(join(dir, 'blobs', h.slice(0, 2)), { recursive: true });
		writeFileSync(join(dir, 'blobs', h.slice(0, 2), h), text);
	}
	db.close();
	mkdirSync(join(dir, 'multipart'));
}

test('a file with any name can be sent', withStore(async (b) => {
	await b.put('a.pdf', 'pages');
	const r = await streamFile(b, 'a.pdf', 'Lindow’s "intro" 日本.pdf', 'application/pdf', new Request('http://x/'), true);
	assert.equal(r.status, 200);
	assert.match(r.headers.get('content-disposition') ?? '', /^attachment; filename="Lindow_s _intro_ __.pdf"; filename\*=UTF-8''Lindow%E2%80%99s/);
}));
