import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hiddenIn, withoutHidden } from './hidden.ts';
import { apart, zip } from './zip.ts';

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
/** Camera, time, how to turn it (6), and a place. */
const EXIF = (() => {
	const b = new Uint8Array(120);
	const v = new DataView(b.buffer);
	const tag = (at: number, id: number, type: number, count: number, value: number) => (v.setUint16(at, id), v.setUint16(at + 2, type), v.setUint32(at + 4, count), type === 3 ? v.setUint16(at + 8, value) : v.setUint32(at + 8, value));
	b.set([77, 77, 0, 42, 0, 0, 0, 8, 0, 4]);
	tag(10, 0x110, 2, 4, 0);
	tag(22, 0x112, 3, 1, 6);
	tag(34, 0x132, 2, 4, 0);
	tag(46, 0x8825, 4, 1, 70);
	v.setUint16(70, 1);
	tag(72, 2, 5, 3, 0);
	return [...b];
})();
const segment = (mark: number, body: number[]) => [0xff, mark, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
const chunk = (name: string, body: number[]) => [0, 0, 0, body.length, ...ascii(name), ...body, 0, 0, 0, 0];

test('a JPEG loses its notes, and nothing of the picture', () => {
	const picture = [...segment(0xdb, [0, 1, 2]), ...segment(0xda, [1]), 5, 0xff, 0, 6, 0xff, 0xd1, 7];
	const colors = segment(0xe2, ascii('ICC_PROFILE\0'));
	const file = new Uint8Array([0xff, 0xd8, ...segment(0xe1, [...ascii('Exif\0\0'), ...EXIF]), ...colors, ...segment(0xfe, ascii('hello')), ...picture, 0xff, 0xd9, ...ascii('a short video')]);
	assert.deepEqual(hiddenIn(file), ['the place', 'the camera', 'the time']);
	const clean = withoutHidden(file)!;
	assert.deepEqual(hiddenIn(clean), []);
	// It's still turned upright.
	assert.equal(clean[2 + 29], 6);
	assert.deepEqual([...clean.subarray(38)], [...colors, ...picture, 0xff, 0xd9]);
});

test('PNG and WebP too, and anything else is left alone', () => {
	const [head, end] = [[0x89, ...ascii('PNG\r\n\x1a\n')], chunk('IEND', [])];
	const png = new Uint8Array([...head, ...chunk('IDAT', [1]), ...chunk('eXIf', EXIF), ...chunk('tEXt', [1]), ...end]);
	assert.equal(hiddenIn(png).length, 3);
	assert.deepEqual([...withoutHidden(png)!], [...head, ...chunk('IDAT', [1]), ...end]);

	const riff = (name: string, body: number[]) => [...ascii(name), body.length, 0, 0, 0, ...body];
	const [vp8x, vp8] = [(flags: number) => riff('VP8X', [flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]), riff('VP8 ', [1, 2])];
	const webp = new Uint8Array([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP'), ...vp8x(0x1c), ...vp8, ...riff('EXIF', EXIF)]);
	assert.equal(hiddenIn(webp).length, 3);
	assert.deepEqual([...withoutHidden(webp)!], [...ascii('RIFF'), 32, 0, 0, 0, ...ascii('WEBP'), ...vp8x(0x10), ...vp8]);

	assert.equal(withoutHidden(new Uint8Array(ascii('GIF89a'))), null);
	// Cut off in the middle of its notes.
	assert.deepEqual(hiddenIn(png.subarray(0, 60)), []);
});

test('a ZIP that others can open', async () => {
	assert.deepEqual(apart(['a.jpg', 'A.jpg', 'a.jpg', 'b']), ['a.jpg', 'A 2.jpg', 'a 3.jpg', 'b']);
	const dir = mkdtempSync(join(tmpdir(), 'zip-'));
	try {
		const files = [{ name: 'é.txt', blob: new Blob(['one']) }, { name: 'é.txt', blob: new Blob(['two and more']) }];
		writeFileSync(join(dir, 'a.zip'), new Uint8Array(await (await zip(files)).arrayBuffer()));
		execFileSync('unzip', ['-q', 'a.zip'], { cwd: dir });
		assert.equal(readFileSync(join(dir, 'é 2.txt'), 'utf8'), 'two and more');
	} catch (err) {
		// A machine without unzip: the names above were checked.
		if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
	} finally {
		rmSync(dir, { recursive: true });
	}
});
