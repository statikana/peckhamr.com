import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OWNER_USER_ID } from '../auth/owner.ts';
import { openSqlite } from '../platform/sqlite.ts';
import { subjectOf } from './scope.ts';
import { fileSource, replacePassages } from './store.ts';

test('what a question is about: its name, what belongs to it, and why it can’t be read', async () => {
	const site = openSqlite(':memory:', { migrate: ['auth', 'drive'] });
	const index = openSqlite(':memory:', { migrate: ['index'] });
	const folder = (id: string, parent: string) => site.prepare('INSERT INTO drive_folders (id, owner_id, parent_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)').bind(id, OWNER_USER_ID, parent, `Folder ${id}`).run();
	/** `known`: what documents.ts wrote down once it had read it. */
	const file = async (id: string, name: string, mime: string, inside: string, known?: { passages?: number; pages?: number; error?: string }, more: { size?: number; trashed?: number } = {}) => {
		await site.prepare('INSERT INTO drive_files (id, owner_id, folder_id, name, mime_type, size_bytes, r2_key, created_at, updated_at, trashed_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?)').bind(id, OWNER_USER_ID, inside, name, mime, more.size ?? 1, `cosmo:${name}`, more.trashed ?? 0).run();
		if (known) await index.prepare("INSERT INTO indexed_files (file_id, stamp, passages, pages, error, indexed_at) VALUES (?, '', ?, ?, ?, 1)").bind(id, known.passages ?? 0, known.pages ?? 0, known.error ?? '').run();
	};
	await folder('a', '');
	await folder('b', 'a');
	await folder('empty', '');
	await folder('new', '');
	await file('good', 'Lecture.pdf', 'application/pdf', 'a', { passages: 3 });
	await file('deep', 'Slides.pptx', '', 'b', { passages: 2 });
	await file('gone', 'Old.pdf', 'application/pdf', 'b', { passages: 2 }, { trashed: 5 });
	await file('zip', 'All.zip', 'application/zip', 'b');
	await file('fresh', 'New.pdf', 'application/pdf', 'new');
	await file('talk', 'talk.m4a', 'audio/mp4', '');
	await file('scan', 'scan.pdf', 'application/pdf', '', { pages: 4 });
	await file('blank', 'blank.pdf', 'application/pdf', '', {});
	await file('locked', 'locked.pdf', 'application/pdf', '', { error: 'it has a password' });
	await file('huge', 'huge.pdf', 'application/pdf', '', undefined, { size: 5e9 });
	await file('board', 'board.jpg', 'image/jpeg', '');
	await index.prepare("INSERT INTO notes (path, course, title, content, sha256, size_bytes, updated_at) VALUES ('q/a.md', 'q', 'Beams', 'x', '', 1, 1)").run();
	await index.batch(await replacePassages(index, 'note:q/a.md', [{ kind: 'note', title: 'Beams', course: 'q', place: '', at: 0, body: 'x' }]));

	const about = (a: string) => subjectOf({ site, index }, a);
	assert.deepEqual([(await about('')).scope, (await about('notes')).scope, (await about('course:quantum')).scope], [{}, { notesOnly: true }, { course: 'quantum' }]);
	const good = await about('file:good');
	assert.deepEqual([good.name, good.words, good.scope.sources, good.why], ['Lecture.pdf', 'their file "Lecture.pdf"', [fileSource('good')], '']);
	const a = await about('folder:a');
	assert.deepEqual([a.name, a.scope.sources?.sort(), a.why, a.note], ['Folder a', [fileSource('deep'), fileSource('good')], '', '1 of its 3 files can’t be read.']);
	assert.deepEqual([(await about('note:q/a.md')).name, (await about('note:q/b.md')).why], ['Beams', 'That note isn’t there any more.']);

	const why = async (id: string) => { const s = await about(id); return [s.why, !!s.soon]; };
	assert.deepEqual(await why('file:gone'), ['That file isn’t there any more.', false]);
	assert.deepEqual(await why('file:zip'), ['Ask can’t read this kind of file.', false]);
	assert.match(String((await why('file:talk'))[0]), /no transcript yet/);
	assert.match(String((await why('file:scan'))[0]), /pages are pictures/);
	assert.deepEqual(await why('file:blank'), ['There’s no text in it.', false]);
	assert.deepEqual(await why('file:locked'), ['It couldn’t be read: it has a password', false]);
	assert.deepEqual(await why('file:huge'), ['It’s too big to read.', false]);
	assert.equal((await about('file:board')).picture, true);
	assert.deepEqual([(await why('file:fresh'))[1], (await why('folder:new'))[1]], [true, true], 'can be asked in a moment');
	assert.deepEqual(await why('folder:empty'), ['There’s nothing in this folder.', false]);
	assert.deepEqual(await why('folder:nope'), ['That folder isn’t there any more.', false]);
	site.close();
	index.close();
});
