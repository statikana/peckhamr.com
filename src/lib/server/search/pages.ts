/**
 * Pages the way a person reads them. A PDF's own text garbles formulas, and handwriting on a slide,
 * scans and figures aren't in it at all, so the rig's vision model writes out every page of Cosmo's
 * PDFs, and its pictures (`read_pages` in ~/statikana/rig-runner, about 2.5 s a page). documents.ts
 * puts a file into the index again once all of it has been read. Reading everything took about four hours,
 * so a change to how files are indexed raises READ_VERSION (extract.ts) and keeps what was read.
 *
 * The model misreads names, so the file's own lines are kept next to its reading. Underscores in the
 * prompt make it loop on forms.
 *
 * It happens in the background: some minutes' worth at a time, behind everything else, and none while a game or
 * a reservation has the GPU, or someone is using the chat or the coding agent.
 */
import { COSMO_KEY, type CosmoTree } from '../cosmo/tree.ts';
import { ollamaUrl } from '../platform/model.ts';
import { readHold } from '../runner/gpu.ts';
import { queueJob } from '../runner/jobs.ts';
import { fileKind, MAX_FILE_BYTES } from './extract.ts';

export const PAGES_PER_JOB = 20;
/** Pages in line at a time: some minutes of work, because this is asked once a minute. */
const IN_LINE = 150;
const DAY = 86_400_000;

/** A picture the model reads. A drawing in SVG is text already. */
export const isPicture = (f: { name: string; mime_type: string; size_bytes: number }) => fileKind(f.name, f.mime_type) === 'image' && !/svg/i.test(f.mime_type + f.name) && f.size_bytes <= MAX_FILE_BYTES;

/** A file as it is now: when this changes, its pages are read again. */
export const fileStamp = (f: { size_bytes: number; updated_at: number }) => `${f.size_bytes}:${f.updated_at}`;

/** Which pages have been read, by "file id stamp". */
export async function pagesRead(index: Database): Promise<Map<string, Set<number>>> {
	const out = new Map<string, Set<number>>();
	for (const r of (await index.prepare('SELECT file_id, stamp, page FROM page_texts').all<{ file_id: string; stamp: string; page: number }>()).results) {
		const key = `${r.file_id} ${r.stamp}`;
		out.set(key, (out.get(key) ?? new Set()).add(r.page));
	}
	return out;
}

/** What the model read in one file, by page. */
export async function pageTexts(index: Database, fileId: string, stamp: string): Promise<Map<number, string>> {
	const rows = (await index.prepare('SELECT page, text FROM page_texts WHERE file_id = ? AND stamp = ?').bind(fileId, stamp).all<{ page: number; text: string }>()).results;
	return new Map(rows.map((r) => [r.page, r.text]));
}

/** Nobody is playing, training or talking to a model: loading another one would make them wait. */
export async function gpuIsFree(now: number): Promise<boolean> {
	if (await readHold(now)) return false;
	const res = await fetch(`${ollamaUrl()}/api/ps`, { signal: AbortSignal.timeout(3000) }).catch(() => null);
	if (!res?.ok) return false;
	const { models = [] } = (await res.json()) as { models?: Array<{ name: string }> };
	return models.every((m) => /^(vault\b|qwen3-embedding)/.test(m.name));
}

/** Puts the next pages in line. How many jobs were queued. */
export async function queueReadings(
	dbs: { site: Database; index: Database },
	bucket: FileStore,
	tree: Pick<CosmoTree, 'abs'>,
	input: { ownerId: string; runnerSecret: string },
	now: number,
	free: (now: number) => Promise<boolean> = gpuIsFree
): Promise<number> {
	// One that failed gets another try the next day.
	const jobs = (await dbs.site.prepare("SELECT options_json, status FROM studio_jobs WHERE op = 'read_pages' AND (status IN ('queued', 'running') OR (status = 'error' AND updated_at > ?))").bind(now - DAY).all<{ options_json: string; status: string }>()).results;
	const parts = jobs.map((j) => ({ ...(JSON.parse(j.options_json) as { cosmo_file: string; stamp: string; first: number; last: number }), waiting: j.status !== 'error' }));
	let room = IN_LINE - parts.reduce((s, p) => s + (p.waiting ? p.last - p.first + 1 : 0), 0);
	if (room < PAGES_PER_JOB) return 0;
	const partOf = (id: string, stamp: string, first: number) => `${id} ${stamp} ${first}`;
	const taken = new Set(parts.map((p) => partOf(p.cosmo_file, p.stamp, p.first)));
	const [files, counted, read] = await Promise.all([
		dbs.site
			.prepare("SELECT id, name, mime_type, size_bytes, updated_at, r2_key FROM drive_files WHERE trashed_at = 0 AND r2_key LIKE 'cosmo:%' ORDER BY updated_at DESC")
			.all<{ id: string; name: string; mime_type: string; size_bytes: number; updated_at: number; r2_key: string }>(),
		dbs.index.prepare('SELECT file_id, pages, passages FROM indexed_files WHERE pages > 0').all<{ file_id: string; pages: number; passages: number }>(),
		pagesRead(dbs.index)
	]);
	const pagesOf = new Map(counted.results.map((r) => [r.file_id, r.pages]));
	// Where search knows least comes first: pictures, scans, slides with little text.
	const known = new Map(counted.results.map((r) => [r.file_id, r.passages / r.pages]));
	files.results.sort((a, b) => (known.get(a.id) ?? 0) - (known.get(b.id) ?? 0));

	let queued = 0;
	for (const f of files.results) {
		const pages = fileKind(f.name, f.mime_type) === 'pdf' ? (pagesOf.get(f.id) ?? 0) : isPicture(f) ? 1 : 0;
		const stamp = fileStamp(f);
		const have = read.get(`${f.id} ${stamp}`);
		if (!pages || f.size_bytes > MAX_FILE_BYTES || (have?.size ?? 0) >= pages) continue;
		for (let first = 1; first <= pages; first += PAGES_PER_JOB) {
			if (have?.has(first) || taken.has(partOf(f.id, stamp, first))) continue;
			if (!queued && !(await free(now))) return 0;
			const options = { first, last: Math.min(pages, first + PAGES_PER_JOB - 1), stamp };
			await queueJob(dbs.site, bucket, { ownerId: input.ownerId, key: null, op: 'read_pages', name: f.name, mime: f.mime_type, options, saveFolderId: null, runnerSecret: input.runnerSecret, cosmoFileId: f.id, batch: true }, { path: tree.abs(f.r2_key.slice(COSMO_KEY.length)) }, now);
			queued++;
			room -= options.last - first + 1;
			if (room <= 0) return queued;
		}
	}
	return queued;
}

/** How far it is with everything there is to read now. Null when all of it has been read. */
export async function readingProgress(dbs: { site: Database; index: Database }): Promise<{ done: number; total: number; left_s: number } | null> {
	const [pages, recent] = await Promise.all([
		dbs.index.prepare('SELECT (SELECT COUNT(*) FROM page_texts) AS done, (SELECT COALESCE(SUM(pages), 0) FROM indexed_files) AS total').first<{ done: number; total: number }>(),
		dbs.site
			.prepare("SELECT (updated_at - claimed_at) / 1000.0 AS s, json_extract(options_json, '$.last') - json_extract(options_json, '$.first') + 1 AS pages FROM studio_jobs WHERE op = 'read_pages' AND status = 'converted' AND claimed_at > 0 ORDER BY updated_at DESC LIMIT 40")
			.all<{ s: number; pages: number }>()
	]);
	if (!pages || pages.done >= pages.total) return null;
	const [took, read] = recent.results.reduce(([s, n], r) => [s + r.s, n + r.pages], [0, 0]);
	return { ...pages, left_s: (pages.total - pages.done) * (read ? took / read : 4) };
}

/** Called when the runner has finished a job: keeps what was read. Other kinds of jobs are none of its business. */
export async function keepPages(dbs: { site: Database; index: Database }, bucket: FileStore, jobId: string): Promise<void> {
	const job = await dbs.site.prepare("SELECT options_json, output_r2_key FROM studio_jobs WHERE id = ? AND op = 'read_pages' AND status = 'converted'").bind(jobId).first<{ options_json: string; output_r2_key: string }>();
	const out = job && (await bucket.get(job.output_r2_key));
	if (!out) return;
	const { cosmo_file, stamp } = JSON.parse(job.options_json) as { cosmo_file: string; stamp: string };
	const pages = JSON.parse(new TextDecoder().decode(await out.arrayBuffer())) as Array<[number, string]>;
	await dbs.index.batch(pages.map(([page, text]) => dbs.index.prepare('INSERT OR REPLACE INTO page_texts (file_id, page, stamp, text) VALUES (?, ?, ?, ?)').bind(cosmo_file, page, stamp, text)));
}

/** Drops the readings of files that are gone for good. Those in the trash keep theirs. */
export async function forgetPages(dbs: { site: Database; index: Database }): Promise<void> {
	const there = new Set((await dbs.site.prepare('SELECT id FROM drive_files').all<{ id: string }>()).results.map((r) => r.id));
	const read = (await dbs.index.prepare('SELECT DISTINCT file_id FROM page_texts').all<{ file_id: string }>()).results;
	for (const { file_id } of read) if (!there.has(file_id)) await dbs.index.prepare('DELETE FROM page_texts WHERE file_id = ?').bind(file_id).run();
}
