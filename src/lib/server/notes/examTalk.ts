/**
 * What was said about the exam in class. "You can bring one note card" is said once, in the middle of
 * something else, and never written down. The rig's model reads each transcript once, only the parts
 * around words like exam or midterm (examWords.ts), and gives back what was said and on which line. That it
 * really was said there is checked here, and what isn't sure is left out: a few that are right are
 * worth more than many.
 *
 * Which exam a remark is about is worked out when it's shown, because the dates often come later.
 */
import { guessLecture } from '../../notes/lecture.ts';
import type { Cue } from '../../cosmo/transcript.ts';
import { folderPaths } from '../cosmo/folderPaths.ts';
import { ModelAway, replyAs } from '../platform/model.ts';
import { gpuIsFree } from '../search/pages.ts';
import { courseDates, type Upcoming } from './dates.ts';
import { ABOUT_WORDS, alike, checkMentions, linesOf, stretches, whichExam, type Line, type Mention } from './examWords.ts';

/** Raise it when the question or the checks change enough to read everything again. */
const READ_VERSION = 1;

const SHAPE = {
	type: 'object',
	properties: {
		remarks: {
			type: 'array',
			items: { type: 'object', properties: { line: { type: 'integer' }, said: { type: 'string' }, about: { type: 'string', enum: ABOUT_WORDS }, exam: { type: 'string' } }, required: ['line', 'said', 'about', 'exam'] }
		}
	},
	required: ['remarks']
};

const question = (course: string, day: string, lines: Line[]) => `This is part of a lecture in ${course}${day ? `, given on ${new Date(`${day}T12:00Z`).toLocaleDateString('en-US', { dateStyle: 'full', timeZone: 'UTC' })}` : ''}. A computer wrote down what was said, so a word can be wrong.

${lines.map((l, i) => `[${i + 1}] ${l.text}`).join('\n')}

===

What does the lecturer tell the students here about an exam, midterm, final, quiz or test in this course that is still to come? List what helps someone get ready for it, each thing once:
"line": the number of the line where it is said
"said": a whole short sentence about one thing, that someone who wasn't there understands. For "um, so like, one index card, both sides, that's fine" it's "You can bring one index card, both sides." Keep the lecturer's words for topics, names and numbers, and add nothing
"about": "on it" (a topic that will be on it), "not on it" (a topic that won't: "Integrals are not on it."), "form" (kinds of questions, how many, how long), "bring" (what is allowed: notes, calculator, books), "study" (how to get ready, practice problems, review sessions), "when" (day, time, room)
"exam": what the lecturer calls it if it's one in particular, like "midterm 2", "final" or "quiz", and "" if it's just "the exam"

Leave out:
- "final" and "test" in another sense: the final answer, a final example, a hypothesis test, a test statistic
- exams that are over, in another year or in another place, and stories about them
- homework, and the course material itself
- anything you aren't sure about
Often there is nothing. Then the list is empty.`;

export interface TalkRead {
	/** Transcripts that say nothing about an exam: done without the model. */
	quiet: number;
	/** One the model has read, in how many parts, and what was kept of what it gave. */
	read: { parts: number; given: number; kept: number } | null;
}

/** How often reading a recording broke off. It goes to the back of the line, or it would hold up the rest. */
const broke = new Map<string, number>();

/** Reads the next transcript that's new or has changed, newest lecture first. One with the model at most. */
export async function readNextTalk(
	{ site, index }: { site: Database; index: Database },
	courses: Record<string, string>,
	{ now = Date.now(), free = gpuIsFree, fetcher = fetch }: { now?: number; free?: (now: number) => Promise<boolean>; fetcher?: typeof fetch } = {}
): Promise<TalkRead> {
	const out: TalkRead = { quiet: 0, read: null };
	const [files, done, folders] = await Promise.all([
		site
			.prepare("SELECT f.id, f.name, f.folder_id, t.updated_at FROM drive_files f JOIN drive_file_text t ON t.file_id = f.id WHERE f.trashed_at = 0 AND t.source = 'transcript' AND t.cues != ''")
			.all<{ id: string; name: string; folder_id: string; updated_at: number }>()
			.then((r) => r.results.map((f) => ({ ...f, stamp: `${READ_VERSION}:${f.updated_at}` }))),
		index
			.prepare('SELECT file_id, stamp FROM exam_mentions')
			.all<{ file_id: string; stamp: string }>()
			.then((r) => new Map(r.results.map((m) => [m.file_id, m.stamp]))),
		folderPaths(site)
	]);
	const there = new Set(files.map((f) => f.id));
	for (const id of done.keys()) if (!there.has(id)) await index.prepare('DELETE FROM exam_mentions WHERE file_id = ?').bind(id).run();

	const todo = files
		.filter((f) => done.get(f.id) !== f.stamp)
		.map((f) => ({ ...f, ...guessLecture(`${folders.get(f.folder_id) ?? ''}/${f.name}`, courses) }))
		.filter((f) => f.course)
		.sort((a, b) => (broke.get(a.id) ?? 0) - (broke.get(b.id) ?? 0) || b.date.localeCompare(a.date) || b.updated_at - a.updated_at);
	for (const f of todo) {
		const row = await site.prepare('SELECT cues FROM drive_file_text WHERE file_id = ?').bind(f.id).first<{ cues: string }>();
		const parts = stretches(linesOf(JSON.parse(row?.cues || '[]') as Cue[]));
		const found: Mention[] = [];
		if (parts.length) {
			let given = 0;
			for (const lines of parts) {
				// Between two parts whoever is waiting for the model gets it.
				if (!(await free(now))) return out;
				try {
					const answer = await replyAs<{ remarks: unknown[] }>(SHAPE, { messages: question(courses[f.course] ?? f.course, f.date, lines), most: 1500, fetcher });
					given += answer?.remarks?.length ?? 0;
					for (const m of checkMentions(answer, lines)) if (!found.some((o) => o.about === m.about && alike(o.text, m.text))) found.push(m);
				} catch (err) {
					if (err instanceof ModelAway) {
						broke.set(f.id, (broke.get(f.id) ?? 0) + 1);
						return out;
					}
					if (!(err instanceof SyntaxError)) throw err;
					// Nonsense: nothing is known from this part.
				}
			}
			out.read = { parts: parts.length, given, kept: found.length };
		} else out.quiet++;
		await index.prepare('INSERT OR REPLACE INTO exam_mentions (file_id, stamp, mentions, read_at) VALUES (?, ?, ?, ?)').bind(f.id, f.stamp, JSON.stringify(found), now).run();
		if (out.read) break;
	}
	return out;
}

export interface Said extends Mention {
	file: string;
	recording: string;
	/** The lecture's, or ''. */
	day: string;
}
export interface ExamSaid {
	/** Null: about an exam whose date isn't known. */
	exam: Upcoming | null;
	/** Oldest first. */
	said: Said[];
}
export const examKey = (d: { day: string; title: string } | null) => (d ? `${d.day} ${d.title}` : '');

/** What was said about each exam, by course: all its exams in order, and at the end what belongs to none of them. */
export async function examTalk({ site, index }: { site: Database; index: Database }, courses: Record<string, string>): Promise<Map<string, ExamSaid[]>> {
	const [dates, folders, files, found, hidden] = await Promise.all([
		courseDates(site, index),
		folderPaths(site),
		site.prepare("SELECT f.id, f.name, f.folder_id FROM drive_files f JOIN drive_file_text t ON t.file_id = f.id WHERE f.trashed_at = 0 AND t.source = 'transcript'").all<{ id: string; name: string; folder_id: string }>(),
		index.prepare("SELECT file_id, mentions FROM exam_mentions WHERE mentions != '[]'").all<{ file_id: string; mentions: string }>(),
		site.prepare('SELECT file_id, at, said FROM hidden_mentions').all<{ file_id: string; at: number; said: string }>()
	]);
	const fileOf = new Map(files.results.map((f) => [f.id, f]));
	const out = new Map<string, ExamSaid[]>([...dates].map(([course, list]) => [course, list.map((exam) => ({ exam, said: [] }))]));
	for (const row of found.results) {
		const f = fileOf.get(row.file_id);
		if (!f) continue;
		const { course, date: day } = guessLecture(`${folders.get(f.folder_id) ?? ''}/${f.name}`, courses);
		if (!course) continue;
		const list = out.get(course) ?? [];
		out.set(course, list);
		for (const m of JSON.parse(row.mentions) as Mention[]) {
			// Read again, a remark can be some words and seconds off.
			if (hidden.results.some((h) => h.file_id === f.id && Math.abs(h.at - m.at) < 45 && (h.said === m.text || alike(h.said, m.text)))) continue;
			const exam = whichExam({ day, exam: m.exam }, dates.get(course) ?? []);
			let of = list.find((e) => e.exam === exam);
			if (!of) list.push((of = { exam: null, said: [] }));
			of.said.push({ ...m, file: f.id, recording: f.name, day });
		}
	}
	for (const list of out.values()) for (const e of list) e.said.sort((a, b) => a.day.localeCompare(b.day) || a.recording.localeCompare(b.recording) || a.at - b.at);
	return out;
}

/** Hides a remark that's wrong, for good, or shows it again. */
export async function hideMention(site: Database, m: { file: string; at: number; said: string; hidden: boolean }, now: number): Promise<void> {
	if (m.hidden) await site.prepare('INSERT OR IGNORE INTO hidden_mentions (file_id, at, said, hidden_at) SELECT id, ?, ?, ? FROM drive_files WHERE id = ?').bind(m.at, m.said, now, m.file).run();
	else await site.prepare('DELETE FROM hidden_mentions WHERE file_id = ? AND at = ? AND said = ?').bind(m.file, m.at, m.said).run();
}
