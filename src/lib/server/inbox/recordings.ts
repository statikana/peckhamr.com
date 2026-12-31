/**
 * What happens by itself to a recording in Cosmo's Inbox, however it got there: from Capture, a Shortcut,
 * a link, or the folder on the laptop. The rig writes down what's said in it, once, and once more a day
 * later if that failed. When the words are there, a recording that still has the name we gave it is named
 * after them (words.ts).
 *
 * An album dropped here by mistake can't be told from speech without listening to it. So when more than
 * MANY recordings with names of their own come together, none of them is taken. Folders in the Inbox
 * aren't looked into at all.
 */
import { lstat } from 'node:fs/promises';
import { INBOX, unnamed } from '../../cosmo/capture/names.ts';
import { renameFileRow } from '../cosmo/rows.ts';
import { COSMO_KEY, type CosmoTree } from '../cosmo/tree.ts';
import { queueJob } from '../runner/jobs.ts';
import { buildJobOptions, mediaTypeOf } from '../studio/api.ts';
import { tellingWords } from './words.ts';

export const MANY = 8;
const DAY = 86_400_000;
/** Something may still be writing to a file, or bringing more of them, until this long after the last change. */
const QUIET = 60_000;

const THE_INBOX = `SELECT id FROM drive_folders WHERE parent_id = '' AND trashed_at = 0 AND LOWER(name) = '${INBOX.toLowerCase()}'`;
/** SQL: a file directly in the Inbox. */
export const IN_INBOX = `f.trashed_at = 0 AND f.folder_id IN (${THE_INBOX} AND owner_id = f.owner_id)`;
/** The folder's id, '' if there's none yet. */
export const inboxId = async (db: Database, ownerId: string) => (await db.prepare(`${THE_INBOX} AND owner_id = ?`).bind(ownerId).first<{ id: string }>())?.id ?? '';

export interface Job {
	op: string;
	status: string;
	error: string;
	pct: number;
	/** For pages: which contents of the file it was about. */
	stamp: string;
}

/** The last job about each of these files that's still known. They're forgotten after a week. */
export async function lastJobs(db: Database, fileIds: string[]): Promise<Map<string, Job>> {
	const { results } = await db
		.prepare(
			`SELECT json_extract(options_json, '$.cosmo_file') AS file, op, status, json_extract(options_json, '$.stamp') AS stamp,
			 json_extract(NULLIF(summary_json, ''), '$.error') AS error, json_extract(NULLIF(summary_json, ''), '$.progress_pct') AS pct, MAX(created_at)
			 FROM studio_jobs WHERE op IN ('transcribe', 'lecture_notes', 'read_pages') AND json_extract(options_json, '$.cosmo_file') IN (SELECT value FROM json_each(?))
			 GROUP BY 1`
		)
		.bind(JSON.stringify(fileIds))
		.all<{ file: string; op: string; status: string; stamp: string | null; error: string | null; pct: number | null }>();
	return new Map(results.map((r) => [r.file, { op: r.op, status: r.status, error: r.error ?? '', pct: r.pct ?? 0, stamp: r.stamp ?? '' }]));
}

interface Wordless {
	id: string;
	name: string;
	mime_type: string;
	size_bytes: number;
	r2_key: string;
	source_device: string;
	tries: number;
	tried_at: number;
}

/** `take`: it goes to the rig by itself. `left`: one of too many at once. */
export type Next = 'take' | 'waiting' | 'working' | 'failed' | 'left';

type Due = Wordless & { next: Next; job?: Job };

/** The recordings in the Inbox that have no words yet, and what comes next for each. */
export async function wordless(db: Database, ownerId: string, now: number): Promise<Due[]> {
	const { results } = await db
		.prepare(
			`SELECT f.id, f.name, f.mime_type, f.size_bytes, f.r2_key, f.source_device, COALESCE(t.tries, 0) AS tries, COALESCE(t.tried_at, 0) AS tried_at
			 FROM drive_files f LEFT JOIN inbox_tries t ON t.file_id = f.id AND t.size_bytes = f.size_bytes
			 WHERE f.owner_id = ? AND ${IN_INBOX} AND NOT EXISTS (SELECT 1 FROM drive_file_text w WHERE w.file_id = f.id)
			 ORDER BY f.created_at`
		)
		.bind(ownerId)
		.all<Wordless>();
	const files = results.filter((f) => f.size_bytes > 0 && ['audio', 'video'].includes(mediaTypeOf(f.mime_type, f.name) ?? ''));
	if (!files.length) return [];
	const jobs = await lastJobs(db, files.map((f) => f.id));
	const all = files.map((f): Due => {
		const job = jobs.get(f.id);
		let next: Next = 'take';
		if (job?.status === 'queued') next = 'waiting';
		else if (job?.status === 'running') next = 'working';
		// One that Ryan cancelled isn't asked for again.
		else if (f.tries > 1 || (f.tries && (f.tried_at > now - DAY || job?.error === 'Cancelled'))) next = 'failed';
		return { ...f, next, job };
	});
	const crowd = all.filter((f) => f.next === 'take' && !f.tries && !unnamed(f.name));
	if (crowd.length > MANY) for (const f of crowd) f.next = 'left';
	return all;
}

export interface Rig {
	db: Database;
	bucket: FileStore;
	tree: Pick<CosmoTree, 'abs'>;
	ownerId: string;
	runnerSecret: string;
}

async function ask({ db, bucket, tree, ownerId, runnerSecret }: Rig, f: Wordless, now: number): Promise<boolean> {
	// Noted first, and only if nobody else did meanwhile: an upload and the round each minute look here too.
	const mine = await db
		.prepare(
			`INSERT INTO inbox_tries (file_id, size_bytes, tries, tried_at) VALUES (?, ?, 1, ?)
			 ON CONFLICT(file_id) DO UPDATE SET tries = CASE WHEN size_bytes = excluded.size_bytes THEN tries + 1 ELSE 1 END, size_bytes = excluded.size_bytes, tried_at = excluded.tried_at
			 WHERE size_bytes <> excluded.size_bytes OR tried_at = ?`
		)
		.bind(f.id, f.size_bytes, now, f.tried_at)
		.run();
	if (!mine.meta.changes) return false;
	const from = { path: tree.abs(f.r2_key.slice(COSMO_KEY.length)) };
	await queueJob(db, bucket, { ownerId, key: null, op: 'transcribe', name: f.name, mime: f.mime_type, options: buildJobOptions('transcribe', f.mime_type, f.name, '', {}), saveFolderId: null, runnerSecret, cosmoFileId: f.id }, from, now);
	return true;
}

/** Sends recordings without words to the rig. How many. */
export async function askForWords(rig: Rig, now: number): Promise<number> {
	const due = (await wordless(rig.db, rig.ownerId, now)).filter((f) => f.next === 'take' && f.r2_key.startsWith(COSMO_KEY));
	// What we made and sent is whole. Anything else may be on its way still, and more with it.
	const whole = (f: Wordless) => !!unnamed(f.name) && f.source_device !== 'disk';
	const changed = await Promise.all(due.filter((f) => !whole(f)).map((f) => lstat(rig.tree.abs(f.r2_key.slice(COSMO_KEY.length))).then((s) => s.ctimeMs, () => now)));
	const quiet = now - Math.max(0, ...changed) > QUIET;
	let asked = 0;
	const failed: unknown[] = [];
	for (const f of due) if (quiet || whole(f)) await ask(rig, f, now).then((yes) => (asked += Number(yes)), (err) => failed.push(err));
	if (failed.length) throw failed[0];
	return asked;
}

/** Someone wants this one's words now, however often it was tried. */
export async function askAgain(rig: Rig, fileId: string, now: number): Promise<boolean> {
	const f = (await wordless(rig.db, rig.ownerId, now)).find((f) => f.id === fileId);
	return !!f && f.r2_key.startsWith(COSMO_KEY) && f.next !== 'waiting' && f.next !== 'working' && (await ask(rig, f, now));
}

/** Names recordings after their words: the one a job was about, or all in the Inbox. How many. */
export async function nameByWords(db: Database, tree: Pick<CosmoTree, 'change'>, ownerId: string, now: number, jobId = ''): Promise<number> {
	const { results } = await db
		.prepare(
			`SELECT f.id, f.name, SUBSTR(t.text, 1, 2000) AS text FROM drive_files f JOIN drive_file_text t ON t.file_id = f.id
			 WHERE f.owner_id = ? AND t.source = 'transcript' AND f.name LIKE '____-__-__ __.__ Recording%'
			 AND ${jobId ? "f.trashed_at = 0 AND f.id = (SELECT json_extract(options_json, '$.cosmo_file') FROM studio_jobs WHERE id = ?)" : IN_INBOX}`
		)
		.bind(ownerId, ...(jobId ? [jobId] : []))
		.all<{ id: string; name: string; text: string }>();
	let named = 0;
	for (const f of results) {
		const ours = unnamed(f.name);
		const words = ours && tellingWords(f.text);
		if (!words) continue;
		await tree.change(async () => {
			// Ryan may have given it a name of his own just now.
			const still = await db.prepare('SELECT 1 FROM drive_files WHERE id = ? AND name = ?').bind(f.id, f.name).first();
			if (still) await renameFileRow(db, f.id, `${ours.day} ${words}${ours.ext}`, now).run();
			named += still ? 1 : 0;
		});
	}
	return named;
}
