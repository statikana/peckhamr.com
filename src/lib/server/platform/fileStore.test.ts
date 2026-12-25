import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FileStore } from './fileStore.ts';

function withBucket(fn: (b: FileStore) => Promise<void>) {
	return async () => {
		const dir = mkdtempSync(join(tmpdir(), 'fsbucket-'));
		const b = new FileStore(dir);
		try {
			await fn(b);
		} finally {
			b.close();
			rmSync(dir, { recursive: true, force: true });
		}
	};
}

test('put, head, get, ranges and delete', withBucket(async (b) => {
	await b.put('a/b.txt', 'hello world', { httpMetadata: { contentType: 'text/plain' }, customMetadata: { x: '1' } });
	const head = await b.head('a/b.txt');
	assert.equal(head?.size, 11);
	assert.equal(head?.httpMetadata.contentType, 'text/plain');
	assert.deepEqual(head?.customMetadata, { x: '1' });
	assert.equal(head?.httpEtag, `"${head?.etag}"`);

	const obj = await b.get('a/b.txt');
	assert.equal(await obj?.text(), 'hello world');
	const part = await b.get('a/b.txt', { range: { offset: 6, length: 5 } });
	assert.equal(await new Response(part!.body).text(), 'world');
	assert.deepEqual(part?.range, { offset: 6, length: 5 });
	const suffix = await b.get('a/b.txt', { range: { suffix: 3 } });
	assert.equal(await suffix?.text(), 'rld');

	const h = new Headers();
	obj!.writeHttpMetadata(h);
	assert.equal(h.get('content-type'), 'text/plain');

	await b.put('a/b.txt', new TextEncoder().encode('replaced'));
	assert.equal(await (await b.get('a/b.txt'))?.text(), 'replaced');
	await b.delete(['a/b.txt', 'missing']);
	assert.equal(await b.get('a/b.txt'), null);
	assert.equal(await b.head('a/b.txt'), null);
}));

test('streams and blobs', withBucket(async (b) => {
	await b.put('s', new Blob(['from ', 'a blob']).stream());
	assert.equal(await (await b.get('s'))?.text(), 'from a blob');
	await b.put('e', null);
	assert.equal((await b.head('e'))?.size, 0);
	assert.equal(await (await b.get('e'))?.text(), '');
}));

test('list with prefix, delimiter and cursor', withBucket(async (b) => {
	for (const k of ['_backups/d1/2026-01-01/a.sql.gz', '_backups/d1/2026-01-02/a.sql.gz', '_backups/last-run.json', 'files/1', 'files/2', 'files/3']) {
		await b.put(k, k);
	}
	const top = await b.list({ prefix: '_backups/d1/', delimiter: '/' });
	assert.deepEqual(top.delimitedPrefixes, ['_backups/d1/2026-01-01/', '_backups/d1/2026-01-02/']);
	assert.equal(top.objects.length, 0);
	assert.equal(top.truncated, false);

	const page1 = await b.list({ prefix: 'files/', limit: 2 });
	assert.deepEqual(page1.objects.map((o) => o.key), ['files/1', 'files/2']);
	assert.equal(page1.truncated, true);
	const page2 = await b.list({ prefix: 'files/', limit: 2, cursor: page1.cursor });
	assert.deepEqual(page2.objects.map((o) => o.key), ['files/3']);
	assert.equal(page2.truncated, false);

	const root = await b.list({ delimiter: '/' });
	assert.deepEqual(root.delimitedPrefixes, ['_backups/', 'files/']);
}));

test('multipart upload: complete, resume and abort', withBucket(async (b) => {
	const mp = await b.createMultipartUpload('big', { httpMetadata: { contentType: 'application/octet-stream' } });
	const p1 = await mp.uploadPart(1, 'aaa');
	const p2 = await b.resumeMultipartUpload('big', mp.uploadId).uploadPart(2, new TextEncoder().encode('bbb'));
	const done = await b.resumeMultipartUpload('big', mp.uploadId).complete([p1, p2]);
	assert.equal(done.size, 6);
	assert.match(done.etag, /-2$/);
	assert.equal(await (await b.get('big'))?.text(), 'aaabbb');
	assert.equal((await b.head('big'))?.httpMetadata.contentType, 'application/octet-stream');
	await assert.rejects(b.resumeMultipartUpload('big', mp.uploadId).uploadPart(3, 'x'));

	const other = await b.createMultipartUpload('gone');
	await other.uploadPart(1, 'x');
	await other.abort();
	await assert.rejects(b.resumeMultipartUpload('gone', other.uploadId).complete([{ partNumber: 1, etag: '' }]));
	assert.equal(await b.head('gone'), null);
}));

test('multipart upload with fixed parts: any order, sent twice, nothing missing', withBucket(async (b) => {
	const buf = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
	const up = await b.createMultipartUpload('big', { httpMetadata: { contentType: 'video/mp4' }, partBytes: 4 });
	const again = b.resumeMultipartUpload('big', up.uploadId);
	const [p3, p1] = await Promise.all([again.uploadPart(3, buf('cc')), again.uploadPart(1, buf('aaaa'))]);
	await assert.rejects(again.complete([p1, { partNumber: 2, etag: 'x' }, p3]), /Part 2 was not uploaded/);
	await again.uploadPart(2, buf('xxxx'));
	const p2 = await again.uploadPart(2, buf('bbbb'));
	await assert.rejects(again.uploadPart(4, buf('too long')), /no longer than/);
	await assert.rejects(again.complete([p1, { ...p2, etag: p1.etag }, p3]), /does not match/);
	const done = await again.complete([p1, p2, p3]);
	assert.equal(done.size, 10);
	assert.equal(await (await b.get('big'))?.text(), 'aaaabbbbcc');
	assert.equal((await b.head('big'))?.httpMetadata.contentType, 'video/mp4');
}));
