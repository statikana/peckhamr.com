import test from 'node:test';
import assert from 'node:assert/strict';
import { fullViewHref, readFullView } from './fullView.ts';

const ORIGIN = 'https://peckhamr.com';
const back = (href: string) => readFullView(new URL(href, ORIGIN).hash, ORIGIN);

test('a file opened full screen comes back as it went in', () => {
	const drive = { src: '/cosmo/api?action=download&id=abc&v=12', name: 'notes #1 & more.md', size: 2048 };
	assert.deepEqual(back(fullViewHref(drive)), drive);
	const rig = { src: '/cosmo/rig/api?op=file&v=1&path=%2Fmnt%2Fa%20b.pdf', name: 'a b.pdf', size: 9, at: 3 };
	assert.deepEqual(back(fullViewHref(rig)), rig);
	const key = { src: '/cosmo/api/key?token=t0k&file=f1', name: 'x.png', size: 1 };
	assert.deepEqual(back(fullViewHref(key)), key);
});

test('only Cosmo’s own download addresses are shown', () => {
	const bad = ['https://evil.example/x.md', '//evil.example/x.md', '/cosmo/api/../../api/auth/me', '/blog/', 'javascript:alert(1)', '/cosmo/apix?x=1', ''];
	for (const src of bad) assert.equal(back(fullViewHref({ src, name: 'x.md', size: 1 })), null, src);
	assert.equal(readFullView('#src=%2Fcosmo%2Fapi', ORIGIN), null, 'no name');
});

test('a size or position that isn’t a number is dropped', () => {
	assert.deepEqual(readFullView('#src=%2Fcosmo%2Fapi%3Fid%3D1&name=a&size=lots&at=-4', ORIGIN), { src: '/cosmo/api?id=1', name: 'a', size: 0 });
});
