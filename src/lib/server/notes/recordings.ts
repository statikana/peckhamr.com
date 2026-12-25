/** Which recordings in Cosmo have lecture notes: the overview (overview.ts) and the batches (batch.ts) ask here. */

const COMMON = new Set('lecture recording recorded video audio copy captioned captions part class with from the and'.split(' '));

/** "Tristan 1.mp4" and "Tristan & Isolt Part 1": a word in common, and the same numbers. */
export function sameLecture(recording: string, title: string): boolean {
	const words = (s: string) => (s.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((w) => !COMMON.has(w));
	const numbers = (s: string) => (s.match(/\d+/g) ?? []).map(Number).join(' ');
	const name = recording.replace(/\.\w{2,4}$/, '');
	const there = new Set(words(title));
	return numbers(name) === numbers(title) && words(name).some((w) => there.has(w));
}

export type NotesState = 'done' | 'waiting' | '';

/**
 * Answers for one recording after another: `done` when a note says it's from it, a job here made
 * its notes, or the course has a lecture note of that day (of that name, if the recording has no
 * day); `waiting` when the rig has it in line.
 */
export async function recordingNotes(dbs: { site: Database; index: Database }): Promise<(file: { id: string; name: string }, course: string, day: string) => NotesState> {
	const [jobs, notes] = await Promise.all([
		dbs.site
			.prepare("SELECT json_extract(options_json, '$.cosmo_file') AS file, MAX(status = 'converted') AS done FROM studio_jobs WHERE op = 'lecture_notes' AND status IN ('queued', 'running', 'converted') AND json_extract(options_json, '$.cosmo_file') IS NOT NULL GROUP BY 1")
			.all<{ file: string; done: number }>(),
		dbs.index.prepare("SELECT course, title, doc_date, recording FROM notes WHERE path LIKE '%/recordings/%'").all<{ course: string; title: string; doc_date: string; recording: string }>()
	]);
	const made = new Map(jobs.results.map((j) => [j.file, !!j.done]));
	const from = new Set(notes.results.map((n) => n.recording).filter(Boolean));
	return (file, course, day) => {
		if (made.get(file.id) || from.has(file.id) || notes.results.some((n) => n.course === course && (day ? n.doc_date === day : sameLecture(file.name, n.title)))) return 'done';
		return made.has(file.id) ? 'waiting' : '';
	};
}
