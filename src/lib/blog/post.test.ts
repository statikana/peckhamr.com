import assert from 'node:assert/strict';
import { test } from 'node:test';
import { things } from '../home/content.ts';
import { blogLinks, formatPost, isOut, parsePost, slugOf } from './post.ts';

test('a post comes back as it was written, other properties included', () => {
	const p = { title: 'Flight 1: it "flew"', published: '2026-12-25', about: ['m-ast', 'dlm'], page: '', extra: ['mood: good', 'tags:', '  - a'], body: 'Hello\n\n---\n\nMore' };
	assert.deepEqual(parsePost(formatPost(p)), { ...p, body: `${p.body}\n` });
	assert.deepEqual(parsePost(formatPost({ ...p, about: [], page: 'm-ast' })).page, 'm-ast');
});

test('properties written by hand or by Obsidian', () => {
	const p = parsePost('---\r\ntitle: "A: b"\r\npublished: 2026-01-02T10:00\r\nabout:\r\n  - m-ast\r\n  - "magic"\r\n---\r\nText');
	assert.deepEqual([p.title, p.published, p.about, p.body], ['A: b', '2026-01-02', ['m-ast', 'magic'], 'Text']);
	assert.deepEqual(parsePost('---\nabout: m-ast, dlm\n---\n').about, ['m-ast', 'dlm']);
	assert.deepEqual([parsePost('Just text', 'My day.md').title, parsePost('Just text').body], ['My day', 'Just text']);
});

test('only a day that has come makes it public', () => {
	const on = (published: string) => isOut(parsePost(`---\npublished: ${published}\n---\n`), '2026-12-25');
	assert.deepEqual(['2026-12-25', '2026-12-26', '', 'yes', 'soon'].map(on), [true, false, false, false, false]);
	assert.equal(isOut(parsePost('No properties'), '2026-12-25'), false);
});

test('addresses and links', () => {
	assert.deepEqual(["The Drone's first flight!.md", 'Café (2).md', 'write.md', '???.md'].map(slugOf), ['the-drones-first-flight', 'cafe-2', 'write-post', 'untitled-post']);
	assert.deepEqual(['/magic', '/work/dlm', 'First flight#Wind'].map((t) => blogLinks.link(t)), ['https://peckhamr.com/magic', '/work/dlm', '/blog/first-flight']);
	assert.deepEqual(['my%20photo.JPG', 'x.svg'].map((t) => blogLinks.image(t)), ['/blog/picture/my%20photo.JPG', null]);
	assert.equal(new Set(things.map((t) => t.id)).size, things.length);
});
