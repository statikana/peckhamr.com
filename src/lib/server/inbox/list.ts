/**
 * The newest things in the Inbox and what became of each: the words of a recording, what was read on a
 * picture, or why there are none yet. Capture (/cosmo/capture/) shows it below its buttons.
 */
import { unnamed } from '../../cosmo/capture/names.ts';
import { readHold } from '../runner/gpu.ts';
import { retryJob, runnerOnline } from '../runner/queue.ts';
import { fileStamp, isPicture, pageTexts } from '../search/pages.ts';
import { mediaTypeOf } from '../studio/api.ts';
import { IN_INBOX, askAgain, inboxId, lastJobs, wordless, type Job, type Rig } from './recordings.ts';
import { tellingWords } from './words.ts';

const NEWEST = 10;
/** So much of the words comes with the list. */
const START = 280;

export interface Captured {
	id: string;
	name: string;
	mime_type: string;
	size_bytes: number;
	created_at: number;
	updated_at: number;
	kind: 'recording' | 'picture' | 'file';
	/** `empty`: nothing was said, or nothing is on it. `left`: one of too many recordings at once. '': there's nothing to wait for. */
	state: 'done' | 'empty' | 'waiting' | 'working' | 'failed' | 'left' | '';
	words: string;
	/** There are more words than these. */
	more: boolean;
	pct: number;
	error: string;
	/** It's tried again by itself. */
	again: boolean;
}

/** Why the rig isn't at it: '' if it is, or will be in a moment. */
export interface Wait {
	why: 'game' | 'reservation' | 'away' | '';
	until: number | null;
}

type Dbs = { site: Database; index: Database };
type Row = Pick<Captured, 'id' | 'name' | 'mime_type' | 'size_bytes' | 'created_at' | 'updated_at'> & { source: string | null; text: string | null };

function start(text: string): { words: string; more: boolean } {
	const all = text.trim();
	if (all.length <= START) return { words: all, more: false };
	return { words: all.slice(0, START).replace(/\s+\S*$/, ''), more: true };
}

/** `able`: there's a rig to do it. Without one nothing is ever waited for. */
export async function newest(dbs: Dbs, ownerId: string, now: number, able: boolean): Promise<{ files: Captured[]; folder: string; wait: Wait }> {
	const [rows, folder] = await Promise.all([
		dbs.site
			.prepare(
				`SELECT f.id, f.name, f.mime_type, f.size_bytes, f.created_at, f.updated_at, t.source, SUBSTR(t.text, 1, ${START * 2}) AS text
				 FROM drive_files f LEFT JOIN drive_file_text t ON t.file_id = f.id WHERE f.owner_id = ? AND ${IN_INBOX} ORDER BY f.created_at DESC, f.id DESC LIMIT ${NEWEST}`
			)
			.bind(ownerId)
			.all<Row>(),
		inboxId(dbs.site, ownerId)
	]);
	const next = new Map((await wordless(dbs.site, ownerId, now)).map((f) => [f.id, f]));
	const jobs = await lastJobs(dbs.site, rows.results.filter(isPicture).map((f) => f.id));
	const files = await Promise.all(
		rows.results.map(async ({ source, text, ...f }): Promise<Captured> => {
			const media = mediaTypeOf(f.mime_type, f.name);
			const kind = media === 'audio' || media === 'video' ? 'recording' : isPicture(f) ? 'picture' : 'file';
			const item: Captured = { ...f, kind, state: '', words: '', more: false, pct: 0, error: '', again: false };
			const have = kind === 'picture' ? (await pageTexts(dbs.index, f.id, fileStamp(f))).get(1) : kind === 'recording' && source ? (text ?? '') : undefined;
			// Its words come a moment before its name does.
			if (have !== undefined && unnamed(f.name) && tellingWords(have)) return { ...item, state: 'working', ...start(have) };
			if (have !== undefined) return { ...item, state: have.trim() ? 'done' : 'empty', ...start(have) };
			if (!able || kind === 'file') return item;
			if (kind === 'recording') {
				const n = next.get(f.id);
				if (!n) return item; // empty, or not in the folder yet
				return { ...item, ...about(n.job), state: n.next === 'take' ? 'waiting' : n.job?.status === 'converted' ? 'working' : n.next, again: n.tries === 1 && n.job?.error !== 'Cancelled' };
			}
			const job = jobs.get(f.id);
			if (job?.op !== 'read_pages' || job.stamp !== fileStamp(f)) return { ...item, state: 'waiting' };
			return { ...item, ...about(job), state: job.status === 'running' ? 'working' : job.status === 'error' ? 'failed' : 'waiting', again: true };
		})
	);
	const pending = files.some((f) => f.state === 'waiting');
	return { files, folder, wait: pending ? await holdUp(dbs.site, now) : { why: '', until: null } };
}

const about = (job?: Job) => ({ pct: job?.status === 'running' ? job.pct : 0, error: job?.status === 'error' ? job.error.slice(0, 200) : '' });

async function holdUp(db: Database, now: number): Promise<Wait> {
	const hold = await readHold(now);
	if (hold) return { why: hold.by, until: hold.until };
	return { why: (await runnerOnline(db, 'studio', now)) ? '' : 'away', until: null };
}

/** All the words of one, or null if there are none. */
export async function wordsOf(dbs: Dbs, ownerId: string, id: string): Promise<string | null> {
	const f = await dbs.site
		.prepare('SELECT f.id, f.name, f.mime_type, f.size_bytes, f.updated_at, t.text FROM drive_files f LEFT JOIN drive_file_text t ON t.file_id = f.id WHERE f.id = ? AND f.owner_id = ?')
		.bind(id, ownerId)
		.first<Row>();
	if (!f) return null;
	return (isPicture(f) ? (await pageTexts(dbs.index, f.id, fileStamp(f))).get(1) : f.text)?.trim() || null;
}

/** Another try, because someone asked for it. */
export async function tryAgain(rig: Rig, id: string, now: number): Promise<boolean> {
	if (await askAgain(rig, id, now)) return true;
	const job = await rig.db.prepare("SELECT id FROM studio_jobs WHERE op = 'read_pages' AND status = 'error' AND json_extract(options_json, '$.cosmo_file') = ? ORDER BY created_at DESC LIMIT 1").bind(id).first<{ id: string }>();
	return !!job && (await retryJob(rig.db, job.id, now));
}
