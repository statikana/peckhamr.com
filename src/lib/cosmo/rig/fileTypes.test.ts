import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kindOf, mimeOf, servedType } from './fileTypes.ts';

test('kinds by name', () => {
	assert.deepEqual(['a.JPG', 'b.mkv', 'c.flac', 'd.pdf', 'e.md', 'f.vdf', 'Makefile', 'g.7z', 'h.exe', 'i.pak', 'constructor', 'x.constructor'].map(kindOf), [
		'image', 'video', 'audio', 'pdf', 'markdown', 'text', 'text', 'archive', 'program', 'archive', 'other', 'other'
	]);
	assert.equal(mimeOf('x.nix'), 'text/plain');
});

test('nothing a browser would run is served as itself', () => {
	for (const n of ['a.html', 'a.htm', 'a.js', 'a.mjs', 'a.css', 'a.xml', 'a.json']) assert.equal(servedType(n), 'text/plain; charset=utf-8', n);
	assert.equal(servedType('a.xhtml'), 'application/octet-stream');
	assert.equal(servedType('a.png'), 'image/png');
});
