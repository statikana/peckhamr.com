/**
 * Every recording in a Cosmo folder at once: lecture notes (`lecture_notes`, the course chosen once
 * and each lecture's day taken from its file name, like "2026-11-09 lecture.mp4"), or only the
 * transcript, for search and Ask (`transcribe`). Recordings that have one already (or notes in the
 * vault from elsewhere: recordings.ts), or have one waiting, are skipped. The jobs wait behind everyone else's (studio_jobs.batch), so a semester of
 * lectures never holds up Studio.
 */
import { buildJobOptions } from '../studio/api.ts';
import { queueJob } from '../runner/jobs.ts';
import { COSMO_KEY, type CosmoTree } from '../cosmo/tree.ts';
import { KeyError } from '../cosmo/keys.ts';
import { queueLecture } from './jobs.ts';
import { recordingNotes } from './recordings.ts';

export type BatchOp = 'lecture_notes' | 'transcribe';

export interface BatchResult {
	queued: Array<{ name: string; id: string }>;
	skipped: Array<{ name: string; why: string }>;
}

/** The day in a recording's name, '' if there isn't one. */
export function dayInName(name: string): string {
	return /\b(20\d\d-\d\d-\d\d)\b/.exec(name)?.[1] ?? '';
}

export async function queueRecordingBatch(
	dbs: { site: Database; index: Database },
	bucket: FileStore,
	tree: Pick<CosmoTree, 'abs'>,
	input: { ownerId: string; folderId: string; op: BatchOp; course?: string; runnerSecret: string },
	now: number,
	/** Only say what would be queued (each job copies and hashes its recording, which takes a while). */
	dryRun = false
): Promise<BatchResult> {
	if (input.op !== 'lecture_notes' && input.op !== 'transcribe') throw new KeyError('op must be lecture_notes or transcribe', 400);
	if (input.op === 'lecture_notes' && !input.course) throw new KeyError('Pick one of your courses', 400);
	const { results: files } = await dbs.site
		.prepare(
			`SELECT f.id, f.name, f.mime_type, f.r2_key, t.source AS text_source FROM drive_files f
			 LEFT JOIN drive_file_text t ON t.file_id = f.id
			 WHERE f.folder_id = ? AND f.owner_id = ? AND f.trashed_at = 0 AND (f.mime_type LIKE 'video/%' OR f.mime_type LIKE 'audio/%')
			 ORDER BY f.name`
		)
		.bind(input.folderId, input.ownerId)
		.all<{ id: string; name: string; mime_type: string; r2_key: string; text_source: string | null }>();
	const notesOf = await recordingNotes(dbs);
	const out: BatchResult = { queued: [], skipped: [] };
	for (const f of files) {
		if (!f.r2_key.startsWith(COSMO_KEY)) {
			out.skipped.push({ name: f.name, why: 'not in Cosmo’s folder' });
			continue;
		}
		const job = await dbs.site
			// A lecture's notes bring its transcript too (keepText), so they count for a transcription batch.
			.prepare(`SELECT status FROM studio_jobs WHERE op IN (?, 'lecture_notes') AND json_extract(options_json, '$.cosmo_file') = ? AND status IN ('queued', 'running', 'converted') LIMIT 1`)
			.bind(input.op, f.id)
			.first<{ status: string }>();
		if (job) {
			out.skipped.push({ name: f.name, why: job.status === 'converted' ? 'done already' : 'waiting already' });
			continue;
		}
		if (input.op === 'lecture_notes' && notesOf(f, input.course!, dayInName(f.name)) === 'done') {
			out.skipped.push({ name: f.name, why: 'has notes' });
			continue;
		}
		if (input.op === 'transcribe' && f.text_source === 'transcript') {
			out.skipped.push({ name: f.name, why: 'has a transcript' });
			continue;
		}
		if (dryRun) {
			out.queued.push({ name: f.name, id: '' });
			continue;
		}
		const from = { path: tree.abs(f.r2_key.slice(COSMO_KEY.length)) };
		const id =
			input.op === 'lecture_notes'
				? await queueLecture(dbs, bucket, { ownerId: input.ownerId, name: f.name, mime: f.mime_type, from, course: input.course!, date: dayInName(f.name), runnerSecret: input.runnerSecret, cosmoFileId: f.id, batch: true }, now)
				: await queueJob(
						dbs.site,
						bucket,
						{ ownerId: input.ownerId, key: null, op: 'transcribe', name: f.name, mime: f.mime_type, options: buildJobOptions('transcribe', f.mime_type, f.name, '', {}), saveFolderId: null, runnerSecret: input.runnerSecret, cosmoFileId: f.id, batch: true },
						from,
						now
					);
		out.queued.push({ name: f.name, id });
	}
	return out;
}
