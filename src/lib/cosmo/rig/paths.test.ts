import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bytes, fromHash, isDir, join, jsonLines, nameOf, parentOf, sortRows, toHash, type Row } from './paths.ts';

test('paths survive the hash, odd characters included', () => {
	for (const p of ['/', '/mnt/steam/Half Life 2', '/a/50%/#1?/é&=+']) assert.equal(fromHash(toHash(p)), p);
	assert.deepEqual([fromHash(''), fromHash('#x'), fromHash('#%E0%A4%A')], ['', '', '']);
	assert.deepEqual([join('/', 'a'), join('/a', 'b'), parentOf('/a'), parentOf('/a/b'), nameOf('/a/b'), nameOf('/')], ['/a', '/a/b', '/', '/a', 'b', '/']);
});

test('sorting: folders first by name, biggest first by size', () => {
	const row = (name: string, type: 'dir' | 'file', size: number): Row => ({ path: `/${name}`, entry: { name, type, size, mtime: size, mode: 0 } });
	const rows = [row('b10', 'file', 5), row('b9', 'file', 50), row('z', 'dir', 0), row('A', 'dir', 0)];
	const names = (key: 'name' | 'size', up: boolean) => sortRows(rows, key, up, (r) => (isDir(r.entry) ? 20 : r.entry.size), () => '').map((r) => r.entry.name);
	assert.deepEqual(names('name', true), ['A', 'z', 'b9', 'b10']);
	assert.deepEqual(names('size', false), ['b9', 'A', 'z', 'b10']);
});

test('jsonLines copes with lines split across chunks', async () => {
	const enc = new TextEncoder();
	const body = new ReadableStream({
		start(c) {
			for (const s of ['{"a":', '1}\n{"a":2}\n{"a"', ':3}']) c.enqueue(enc.encode(s));
			c.close();
		}
	});
	const got = [];
	for await (const x of jsonLines<{ a: number }>(new Response(body))) got.push(x.a);
	assert.deepEqual(got, [1, 2, 3]);
});

test('bytes', () => assert.deepEqual([0, 1023, 1536, 5e10, 3e12].map(bytes), ['0 B', '1023 B', '1.5 KB', '47 GB', '2.7 TB']));
