/**
 * Lectures that arrive by themselves. A timer on the laptop (~/nixos/home/laptop/lectures.nix) runs
 * `cosmo lectures auto`, which puts new recordings and slides into Lectures/<course> with the sign-in
 * Ryan's Firefox has, and says here how it went. New recordings get their notes; if the vault has no
 * such course, a transcript, so search and Ask know them.
 *
 * Sign-ins at the university end after some hours, so having none is normal. Only when there was
 * none for days, while a term is on, the phone says so (alerts.ts).
 */
import { guessLecture } from '../../notes/lecture.ts';
import { folderPaths } from '../cosmo/folderPaths.ts';
import type { CosmoTree } from '../cosmo/tree.ts';
import { queueRecordingBatch } from './batch.ts';
import { noteCourses } from './jobs.ts';

const KEY = 'lectures_seen';
const DAY = 86_400_000;

export interface LecturesSeen {
	/** The last time the laptop tried, and the last time it could look at everything. */
	tried: number;
	ok: number;
	/** The site that wanted a sign-in on the last try, or ''. */
	needs: string;
	/** Classes go on until about then: the last thing that's due. */
	until: number;
}

export async function readLecturesSeen(db: Database): Promise<LecturesSeen | null> {
	const row = await db.prepare('SELECT value FROM device_state WHERE key = ?').bind(KEY).first<{ value: string }>();
	return row ? (JSON.parse(row.value) as LecturesSeen) : null;
}

export async function saveLecturesSeen(db: Database, said: { needs?: unknown; until?: unknown }, now: number): Promise<LecturesSeen> {
	const before = await readLecturesSeen(db);
	const needs = String(said.needs || '').replace(/[^a-z0-9.-]/g, '').slice(0, 80);
	const seen: LecturesSeen = { tried: now, ok: needs ? (before?.ok ?? now) : now, needs, until: Math.min(Number(said.until) || before?.until || 0, now + 200 * DAY) };
	await db.prepare('INSERT INTO device_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').bind(KEY, JSON.stringify(seen), now).run();
	return seen;
}

/** The site to open in Firefox, once nothing could be fetched for three days in a running term. */
export function signInWanted(seen: LecturesSeen | null, now: number): string {
	return seen?.needs && now < seen.until && now - seen.ok > 3 * DAY && now - seen.tried < DAY ? seen.needs : '';
}

/** Queues what the recordings in these folders of Lectures/ still need. How many jobs, by folder. */
export async function lecturesArrived(
	dbs: { site: Database; index: Database },
	bucket: FileStore,
	tree: Pick<CosmoTree, 'abs' | 'sync'>,
	input: { ownerId: string; folders: string[]; runnerSecret: string },
	now: number
): Promise<Record<string, number>> {
	await tree.sync();
	const { courses } = await noteCourses(dbs.index);
	const out: Record<string, number> = {};
	for (const [folderId, path] of await folderPaths(dbs.site)) {
		const name = /^Lectures\/([^/]+)$/.exec(path)?.[1];
		if (!name || !input.folders.includes(name)) continue;
		const { course } = guessLecture(path, courses);
		const done = await queueRecordingBatch(dbs, bucket, tree, { ownerId: input.ownerId, folderId, op: course ? 'lecture_notes' : 'transcribe', course, runnerSecret: input.runnerSecret }, now);
		out[name] = done.queued.length;
	}
	return out;
}
