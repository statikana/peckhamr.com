import test from 'node:test';
import assert from 'node:assert/strict';
import { highlight } from './highlight.ts';
import { CODE, languageOf } from './rig/fileTypes.ts';

test('every language a file name can mean has its colors', async () => {
	for (const language of Object.keys(CODE)) assert.match(await highlight('x = 1', language), /x/, language);
	assert.deepEqual(['a.py', 'Dockerfile', 'flake.nix', '.env', 'notes.txt', 'constructor'].map(languageOf), ['python', 'dockerfile', 'nix', 'bash', null, null]);
});

test('markup in code stays text', async () => {
	const html = await highlight('<script>alert("&")</script>', 'xml');
	assert.doesNotMatch(html.replace(/<\/?span[^>]*>/g, ''), /[<>]/);
});
