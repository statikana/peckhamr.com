/**
 * What a question is about (src/lib/search/about.ts), looked up at the moment it's asked: what it's
 * called, which passages belong to it, and if there's nothing to answer from, why. A file that was only
 * just added is read within a minute or two (documents.ts), so that is said apart: it can be waited for.
 */
import { aboutOf } from '../../search/about.ts';
import { OWNER_USER_ID } from '../auth/owner.ts';
import { withSubfolders } from '../cosmo/folderPaths.ts';
import { fileKind, MAX_FILE_BYTES } from './extract.ts';
import type { SearchScope } from './hybrid.ts';
import { fileSource, noteSource } from './store.ts';

export interface Subject {
	/** A file's or folder's name, or a note's title. Empty for everything, the notes and a course. */
	name: string;
	/** For the model: their file "Lecture 4.pdf". */
	words: string;
	scope: SearchScope;
	/** Why it can't be asked about, or ''. */
	why: string;
	/** It can be asked about in a moment. */
	soon?: boolean;
	/** Worth knowing: some files in this folder can't be read. */
	note?: string;
	/** It's a picture, which the model can look at itself. */
	picture?: boolean;
}

interface FileRow {
	id: string;
	name: string;
	mime_type: string;
	size_bytes: number;
	said: number;
	passages: number;
	pages: number;
	error: string | null;
}
type Databases = { site: Database; index: Database };

/** Files that aren't in the trash, with what the index knows of them. */
async function filesWhere({ site, index }: Databases, column: 'id' | 'folder_id', ids: string[]): Promise<FileRow[]> {
	const files = (
		await site
			.prepare(
				`SELECT f.id, f.name, f.mime_type, f.size_bytes, COALESCE(t.source = 'transcript', 0) AS said
				 FROM drive_files f LEFT JOIN drive_file_text t ON t.file_id = f.id
				 WHERE f.${column} IN (SELECT value FROM json_each(?)) AND f.trashed_at = 0`
			)
			.bind(JSON.stringify(ids))
			.all<FileRow>()
	).results;
	const known = new Map(
		(
			await index
				.prepare('SELECT file_id, passages, pages, error FROM indexed_files WHERE file_id IN (SELECT value FROM json_each(?))')
				.bind(JSON.stringify(files.map((f) => f.id)))
				.all<{ file_id: string; passages: number; pages: number; error: string }>()
		).results.map((r) => [r.file_id, r])
	);
	return files.map((f) => ({ ...f, passages: 0, pages: 0, error: null, ...known.get(f.id) }));
}

/** Why there's nothing to read in a file, or null if there is. */
function whyNot(f: FileRow): { why: string; soon?: boolean } | null {
	if (f.passages) return null;
	const kind = fileKind(f.name, f.mime_type);
	if (!kind) return { why: 'Ask can’t read this kind of file.' };
	if (kind === 'recording' && !f.said) return { why: 'This recording has no transcript yet. “Transcribe” in its menu makes one.' };
	if (kind === 'image') return { why: 'Nothing has been read on this picture.' };
	if (f.size_bytes > MAX_FILE_BYTES) return { why: 'It’s too big to read.' };
	if (f.error === null) return { why: 'It’s new, and hasn’t been read yet. That takes a minute or two.', soon: true };
	if (f.error) return { why: `It couldn’t be read: ${f.error}` };
	return { why: f.pages ? 'Its pages are pictures, and the rig hasn’t read them yet.' : 'There’s no text in it.' };
}

export async function subjectOf(dbs: Databases, about: string): Promise<Subject> {
	const { kind, id } = aboutOf(about);
	const gone = (what: string): Subject => ({ name: '', words: '', scope: { sources: [] }, why: `${what} isn’t there any more.` });
	switch (kind) {
		case '':
			return { name: '', words: '', scope: {}, why: '' };
		case 'notes':
			return { name: '', words: '', scope: { notesOnly: true }, why: '' };
		case 'course':
			return { name: '', words: '', scope: { course: id }, why: '' };
		case 'note': {
			const note = await dbs.index.prepare('SELECT title FROM notes WHERE path = ?').bind(id).first<{ title: string }>();
			if (!note) return gone('That note');
			const text = await dbs.index.prepare('SELECT 1 AS yes FROM passages WHERE source = ? LIMIT 1').bind(noteSource(id)).first();
			return { name: note.title, words: `their note "${note.title}"`, scope: { sources: [noteSource(id)] }, why: text ? '' : 'There’s no text in it.' };
		}
		case 'file': {
			const [file] = await filesWhere(dbs, 'id', [id]);
			if (!file) return gone('That file');
			return { name: file.name, words: `their file "${file.name}"`, scope: { sources: [fileSource(id)] }, why: '', ...whyNot(file), picture: fileKind(file.name, file.mime_type) === 'image' };
		}
		case 'folder': {
			const folder = await dbs.site.prepare('SELECT name FROM drive_folders WHERE id = ? AND trashed_at = 0').bind(id).first<{ name: string }>();
			if (!folder) return gone('That folder');
			const files = await filesWhere(dbs, 'folder_id', await withSubfolders(dbs.site, OWNER_USER_ID, id));
			const can = files.filter((f) => f.passages);
			const cant = files.length - can.length;
			const subject = { name: folder.name, words: `the files in their folder "${folder.name}"`, scope: { sources: can.map((f) => fileSource(f.id)) } };
			if (can.length) return { ...subject, why: '', note: cant ? `${cant} of its ${files.length} files can’t be read.` : undefined };
			if (!files.length) return { ...subject, why: 'There’s nothing in this folder.' };
			const soon = files.some((f) => whyNot(f)?.soon);
			return { ...subject, why: soon ? 'Its files are new, and haven’t been read yet. That takes a minute or two.' : 'None of the files in it can be read.', soon };
		}
	}
}
