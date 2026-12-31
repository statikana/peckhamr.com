import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isQuestion, searchEverything } from './launcherSearch.ts';

test('questions are told from things to look up', () => {
	for (const q of ['why do photons bunch', 'midterm date?', 'How does a beam splitter work']) assert.ok(isQuestion(q), q);
	for (const q of ['wave equation', 'eecs 280', 'what if', 'howard', 'is']) assert.ok(!isQuestion(q), q);
});

test('files open at their page, notes at their heading; strangers only get what is public', async (t) => {
	const asked: string[] = [];
	const answers: Record<string, unknown> = {
		'/cosmo/api': { folders: [], files: [{ id: 'fil_1', name: 'Lecture 2.pdf', folder_id: 'q', size_bytes: 5e6, match_snippet: 'the wave equation', match_place: 'p. 14', match_at: 14 }, { id: 'fil_2', name: 'wave.txt', folder_id: 'q', size_bytes: 1536 }], all_folders: [{ id: 'l', name: 'Lectures', parent_id: '' }, { id: 'q', name: 'EECS 498', parent_id: 'l' }] },
		'/notes/api': { hits: [{ path: 'quantum/a.md', course: 'quantum', title: 'Waves', heading: 'The equation', snippet: 'x' }] }
	};
	const earlier = { asks: [{ id: '0123456789abcdef', at: 0, title: 'How fast is a wave?', photo: false, about: 'course:quantum', about_name: '', live: false }] };
	t.mock.method(globalThis, 'fetch', async (url: string) => {
		asked.push(url.split('?')[0]);
		const body = url.includes('action=asks') ? earlier : answers[url.split('?')[0]];
		return body ? Response.json(body) : new Response('', { status: 500 });
	});
	const found = await searchEverything('wave', true, new AbortController().signal);
	assert.deepEqual(found.map((r) => [r.href, r.meta, r.hint]), [
		['/cosmo/#file=fil_1&at=14', 'p. 14', 'the wave equation'],
		['/cosmo/#file=fil_2', '1.5 KB', 'In Lectures/EECS 498'],
		['/notes/?note=quantum%2Fa.md#The%20equation', 'EECS 498', 'x'],
		['/cosmo/#ask=0123456789abcdef', found.at(-1)?.meta, 'About EECS 498']
	]);
	asked.length = 0;
	await searchEverything('wave', false, new AbortController().signal);
	assert.deepEqual(asked, ['/notes/api', '/courses/api/courses']);
});
