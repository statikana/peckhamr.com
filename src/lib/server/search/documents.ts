/**
 * Keeps Cosmo's documents in the index (index.sqlite: passages), like notes/vaultIndex.ts does for the
 * vault: new and changed files are read (search/extract.ts), deleted or trashed ones leave. A file's
 * stamp (size, change time, when its transcript or OCR text came, and whether the rig's model has read
 * its pages: pages.ts) says when to read it again;
 * one that can't be read is noted with its error and left until it changes.
 *
 * Runs a little at a time (`budgetMs`), newest files first, so a first pass over thousands of files
 * never holds up the site.
 */
import { guessLecture } from '../../notes/lecture.ts';
import { folderPaths } from '../cosmo/folderPaths.ts';
import { COSMO_KEY, type CosmoTree } from '../cosmo/tree.ts';
import { fileKind, filePassages, MAX_FILE_BYTES, READ_VERSION, type FileKind } from './extract.ts';
import { fileStamp, forgetPages, pagesRead, pageTexts } from './pages.ts';
import { deletePassages, fileSource, replacePassages } from './store.ts';

interface FileRow {
	id: string;
	name: string;
	mime_type: string;
	size_bytes: number;
	updated_at: number;
	r2_key: string;
	folder_id: string;
	text_source: string | null;
	text: string | null;
	cues: string | null;
	text_at: number | null;
}

export interface DocumentSync {
	indexed: number;
	removed: number;
	failed: number;
	/** Files still to read when the budget ran out. */
	left: number;
}

const stampOf = (f: FileRow, pagesDone: boolean) => `v${READ_VERSION}:${fileStamp(f)}:${f.text_at ?? 0}${pagesDone ? ':pages' : ''}`;

/** Whether there is anything to read in it yet: recordings and pictures only once their text has been made. */
function readable(f: FileRow, kind: FileKind, pagesDone: boolean): boolean {
	if (kind === 'recording') return f.text_source === 'transcript' && !!f.text?.trim();
	if (kind === 'image') return pagesDone || (f.text_source === 'ocr' && !!f.text?.trim());
	return f.size_bytes <= MAX_FILE_BYTES;
}

export async function syncDocuments(
	site: Database,
	index: Database,
	tree: Pick<CosmoTree, 'abs'>,
	/** The vault's courses (key -> "EECS 498 Quantum Photonics"), to tell which course a folder is for. */
	courses: Record<string, string>,
	budgetMs = 20_000,
	now = Date.now()
): Promise<DocumentSync> {
	const started = Date.now();
	const files = (
		await site
			.prepare(
				`SELECT f.id, f.name, f.mime_type, f.size_bytes, f.updated_at, f.r2_key, f.folder_id, t.source AS text_source, t.text, t.cues, t.updated_at AS text_at
				 FROM drive_files f LEFT JOIN drive_file_text t ON t.file_id = f.id
				 WHERE f.trashed_at = 0 AND f.r2_key LIKE 'cosmo:%' ORDER BY f.updated_at DESC`
			)
			.all<FileRow>()
	).results;
	await forgetPages({ site, index });
	const read = await pagesRead(index);
	const known = new Map((await index.prepare('SELECT file_id, stamp, pages FROM indexed_files').all<{ file_id: string; stamp: string; pages: number }>()).results.map((r) => [r.file_id, r]));
	const live = new Map<string, { file: FileRow; kind: FileKind; pagesDone: boolean }>();
	for (const f of files) {
		const kind = fileKind(f.name, f.mime_type);
		const pages = kind === 'image' ? 1 : (known.get(f.id)?.pages ?? 0);
		const pagesDone = pages > 0 && (read.get(`${f.id} ${fileStamp(f)}`)?.size ?? 0) >= pages;
		if (kind && readable(f, kind, pagesDone)) live.set(f.id, { file: f, kind, pagesDone });
	}
	const out: DocumentSync = { indexed: 0, removed: 0, failed: 0, left: 0 };

	for (const id of known.keys()) {
		if (live.has(id)) continue;
		await index.batch([...deletePassages(index, fileSource(id)), index.prepare('DELETE FROM indexed_files WHERE file_id = ?').bind(id)]);
		out.removed++;
	}

	const todo = [...live.values()].filter(({ file, pagesDone }) => known.get(file.id)?.stamp !== stampOf(file, pagesDone));
	const folders = todo.length ? await folderPaths(site) : new Map<string, string>();
	for (const [i, { file, kind, pagesDone }] of todo.entries()) {
		if (Date.now() - started > budgetMs) {
			out.left = todo.length - i;
			break;
		}
		const folder = folders.get(file.folder_id) ?? '';
		const course = guessLecture(`${folder}/${file.name}`, courses).course;
		let found: Awaited<ReturnType<typeof filePassages>> = { passages: [], pages: 0 };
		let error = '';
		try {
			found = await filePassages(
				{ name: file.name, mime: file.mime_type, path: tree.abs(file.r2_key.slice(COSMO_KEY.length)), course },
				kind,
				{
					text: file.text ?? '',
					cues: file.cues ? (JSON.parse(file.cues) as Array<[number, string]>) : undefined,
					pages: pagesDone ? await pageTexts(index, file.id, fileStamp(file)) : undefined
				}
			);
		} catch (err) {
			error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
			out.failed++;
		}
		await index.batch([
			...(await replacePassages(index, fileSource(file.id), found.passages)),
			index
				.prepare('INSERT OR REPLACE INTO indexed_files (file_id, stamp, passages, pages, error, indexed_at) VALUES (?, ?, ?, ?, ?, ?)')
				.bind(file.id, stampOf(file, pagesDone), found.passages.length, found.pages, error, now)
		]);
		if (!error) out.indexed++;
	}
	return out;
}
