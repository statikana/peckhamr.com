import test from 'node:test';
import assert from 'node:assert/strict';
import { addFile, fileKind, summarize, type FolderContents } from './folderSummary.ts';
import { applyMigrations, openSqlite } from '../server/platform/sqlite.ts';
import { folderContents } from '../server/cosmo/folderContents.ts';

test('file kinds from type and name', () => {
	assert.equal(fileKind('application/pdf', 'x'), 'pdf');
	assert.equal(fileKind('text/markdown', 'homelab-master-plan.md'), 'document');
	assert.equal(fileKind('application/octet-stream', 'notes.MD'), 'document');
	assert.equal(fileKind('image/jpeg', 'IMG_1.jpg'), 'image');
	assert.equal(fileKind('', 'budget.xlsx'), 'spreadsheet');
	assert.equal(fileKind('application/zip', 'a.zip'), 'archive');
	assert.equal(fileKind('application/json', 'data.json'), 'code');
	assert.equal(fileKind('application/x-whatever', 'blob.bin'), 'file');
});

test('summaries read naturally', () => {
	const c = (folders: number, kinds: FolderContents['kinds']): FolderContents => ({ folders, kinds });
	assert.equal(summarize(c(0, {})), 'Empty');
	assert.equal(summarize(c(0, { document: 2 })), '2 documents');
	assert.equal(summarize(c(0, { pdf: 1 })), '1 PDF');
	assert.equal(summarize(c(1, {})), '1 folder');
	assert.equal(summarize(c(2, { pdf: 1 })), '1 PDF and 2 folders');
	assert.equal(summarize(c(1, { image: 3, pdf: 2 })), '3 images, 2 PDFs and 1 folder');
	assert.equal(summarize(c(2, { image: 3, pdf: 2, video: 1 })), '3 images, 2 PDFs and 3 more');
	const d: FolderContents = { folders: 0, kinds: {} };
	addFile(d, 'image/png', 'a.png');
	addFile(d, 'image/png', 'b.png');
	assert.equal(summarize(d), '2 images');
});

test('counts direct children only, with subfolders as items', async () => {
	const db = openSqlite(':memory:');
	applyMigrations(db, 'drive');
	await db
		.prepare(
			`INSERT INTO drive_folders (id, parent_id, owner_id, name, created_at, updated_at, trashed_at) VALUES
			 ('home', '', 'o', 'Homelab', 1, 1, 0), ('duet', '', 'o', 'Duet', 1, 1, 0), ('studio', '', 'o', 'studio', 1, 1, 0),
			 ('sub', 'studio', 'o', 'renders', 1, 1, 0), ('gone', 'duet', 'o', 'old', 1, 1, 5)`
		)
		.run();
	await db
		.prepare(
			`INSERT INTO drive_files (id, folder_id, owner_id, name, mime_type, r2_key, created_at, updated_at, trashed_at) VALUES
			 ('f1', 'home', 'o', 'plan.md', 'text/markdown', 'k', 1, 1, 0),
			 ('f2', 'home', 'o', 'todo.md', 'text/markdown', 'k', 1, 1, 0),
			 ('f3', 'studio', 'o', 'out.pdf', 'application/pdf', 'k', 1, 1, 0),
			 ('f4', 'sub', 'o', 'deep.png', 'image/png', 'k', 1, 1, 0),
			 ('f5', 'duet', 'o', 'trashed.txt', 'text/plain', 'k', 1, 1, 9),
			 ('f6', 'home', 'other-owner', 'not mine.md', 'text/markdown', 'k', 1, 1, 0)`
		)
		.run();
	const got = await folderContents(db, 'o', ['home', 'duet', 'studio']);
	assert.equal(summarize(got.get('home')!), '2 documents');
	assert.equal(summarize(got.get('duet')!), 'Empty', 'trashed items do not count');
	assert.equal(summarize(got.get('studio')!), '1 PDF and 1 folder', 'the subfolder counts, its image does not');
	assert.equal((await folderContents(db, 'o', [])).size, 0);
});
