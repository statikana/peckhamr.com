/**
 * When the exams are. The rig's model reads every syllabus and schedule in Cosmo once, after search
 * has taken its text apart (search/documents.ts). Dates that are only on Canvas arrive the same way:
 * `cosmo lectures get` on the laptop keeps each course's Canvas page as a file next to its slides.
 *
 * The model finds the lines and says what they mean. That the day is really in the file is checked
 * here, so it can't make one up.
 */
import { env } from '../platform/services.ts';
import { fileSource } from '../search/store.ts';

const MODEL = 'vault';
const MOST_CHARS = 40_000;
/** What a file with dates is called, by kind: of three versions of a syllabus only the last one counts. */
const PLANS: Array<[string, RegExp]> = [
	['canvas', /^canvas\.md$/i],
	['syllabus', /syllab/i],
	['schedule', /schedule/i]
];
const planKind = (name: string) => PLANS.find(([, re]) => re.test(name))?.[0] ?? '';
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

export interface CourseDate {
	/** 2026-10-14 */
	day: string;
	/** 13:30, or ''. */
	time: string;
	title: string;
	kind: 'exam' | 'quiz' | 'essay' | 'project';
}
export interface Upcoming extends CourseDate {
	/** The file that says so, in Cosmo. */
	file: string;
}

interface Plan {
	id: string;
	name: string;
	updated_at: number;
	stamp: string;
}

/** Whether a text really has that day in it: 10/14, 10.14, 2026-10-14, Oct 14th, 14 October. */
export function hasDay(text: string, day: string): boolean {
	const [, m, d] = day.split('-').map(Number);
	const month = `${MONTHS[m - 1].slice(0, 3)}(?:${MONTHS[m - 1].slice(3)}|t)?\\.?`;
	return new RegExp(`(?<!\\d)0?${m}\\s?[/.-]\\s?0?${d}(?!\\d)|${month},?\\s+0?${d}(?!\\d)|(?<!\\d)0?${d}(?:st|nd|rd|th)?\\.?\\s+(?:of\\s+)?${month}(?![a-z])`, 'i').test(text);
}

/** The model's answer, down to what holds up: real days that are in the text, in the year the file is from. */
export function checkDates(answer: unknown, text: string, saved: number): CourseDate[] {
	const list = (answer as { dates?: unknown[] } | null)?.dates;
	const out = new Map<string, CourseDate>();
	for (const x of Array.isArray(list) ? (list as Array<Record<string, unknown>>) : []) {
		const day = String(x?.date ?? '');
		const title = String(x?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
		const kind = (['exam', 'quiz', 'essay', 'project'] as const).find((k) => k === x?.kind);
		const at = new Date(`${day}T12:00Z`);
		if (!/^20\d\d-\d\d-\d\d$/.test(day) || at.toJSON()?.slice(0, 10) !== day || Math.abs(at.getTime() - saved) > 300 * 86_400_000) continue;
		if (!title || !kind || !hasDay(text, day)) continue;
		const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(x.time)) ? String(x.time) : '';
		out.set(`${day} ${title.toLowerCase()}`, { day, time, title, kind });
	}
	return [...out.values()].sort((a, b) => (a.day + a.time < b.day + b.time ? -1 : 1));
}

async function plans(site: Database, index: Database): Promise<Plan[]> {
	const files = (await site.prepare("SELECT id, name, updated_at FROM drive_files WHERE trashed_at = 0 AND (name LIKE '%syllab%' OR name LIKE '%schedule%' OR name LIKE 'canvas.md') ORDER BY updated_at DESC").all<Omit<Plan, 'stamp'>>()).results;
	const stamps = new Map((await index.prepare("SELECT file_id, stamp FROM indexed_files WHERE error = ''").all<{ file_id: string; stamp: string }>()).results.map((r) => [r.file_id, r.stamp]));
	return files.filter((f) => stamps.has(f.id)).map((f) => ({ ...f, stamp: stamps.get(f.id)! }));
}

/** Reads the next syllabus that is new or has changed, if there is one. Its name, or '' when there's nothing to do. */
export async function readNextPlan(site: Database, index: Database, courses: Record<string, string>, now = Date.now(), fetcher: typeof fetch = fetch): Promise<string> {
	const all = await plans(site, index);
	const read = (await index.prepare('SELECT file_id, stamp FROM course_dates').all<{ file_id: string; stamp: string }>()).results;
	const done = new Map(read.map((r) => [r.file_id, r.stamp]));
	const live = new Set(all.map((p) => p.id));
	for (const r of read) if (!live.has(r.file_id)) await index.prepare('DELETE FROM course_dates WHERE file_id = ?').bind(r.file_id).run();
	const plan = all.find((p) => done.get(p.id) !== p.stamp);
	if (!plan) return '';

	const passages = (await index.prepare('SELECT course, body FROM passages WHERE source = ? ORDER BY id').bind(fileSource(plan.id)).all<{ course: string; body: string }>()).results;
	const text = passages.map((p) => p.body).join('\n').slice(0, MOST_CHARS);
	const course = passages[0]?.course ?? '';
	let dates: CourseDate[] = [];
	if (course && text.trim()) {
		const res = await fetcher(`${env('OLLAMA_URL') || 'http://127.0.0.1:11434'}/api/chat`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				model: MODEL,
				think: false,
				stream: false,
				messages: [
					{
						role: 'user',
						content: `This is "${plan.name}", from the course ${courses[course] ?? course}, saved in ${new Date(plan.updated_at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}:\n\n${text}\n\n===\n\nList the days when something counts for the grade in class: exams, midterms, finals, quizzes, essays written in class, project presentations. For each: "date" as YYYY-MM-DD (the term, like FA 2026 or Fall 2026, tells you the year; if the text doesn't say, it's the year it was saved), "time" it begins as HH:MM or "" if the text doesn't say, "title" in a few words as the text names it, and "kind". Leave out homework, readings, ordinary lectures, breaks, make-up rules, and everything without a date of its own.`
					}
				],
				format: {
					type: 'object',
					properties: {
						dates: {
							type: 'array',
							items: { type: 'object', properties: { date: { type: 'string' }, time: { type: 'string' }, title: { type: 'string' }, kind: { type: 'string', enum: ['exam', 'quiz', 'essay', 'project'] } }, required: ['date', 'time', 'title', 'kind'] }
						}
					},
					required: ['dates']
				},
				options: { temperature: 0, num_predict: 3000 }
			})
		}).catch(() => null);
		// Off, or a game has the GPU: another time.
		if (!res?.ok) return '';
		try {
			dates = checkDates(JSON.parse(((await res.json()) as { message: { content: string } }).message.content), text, plan.updated_at);
		} catch {
			// Nonsense. Nothing is known then, until the file changes.
		}
	}
	await index.prepare('INSERT OR REPLACE INTO course_dates (file_id, stamp, course, dates, read_at) VALUES (?, ?, ?, ?, ?)').bind(plan.id, plan.stamp, course, JSON.stringify(dates), now).run();
	return plan.name;
}

/** "..._updated_oct26.pdf" is newer than "..._updated_sep30.pdf", whatever order they arrived in. */
function newer(a: Plan, b: Plan): number {
	const said = (name: string) => {
		const m = new RegExp(`(${MONTHS.map((x) => x.slice(0, 3)).join('|')})[a-z]*[ _-]?(\\d{1,2})(?!\\d)`, 'i').exec(name);
		return m ? MONTHS.findIndex((x) => x.startsWith(m[1].toLowerCase())) * 100 + Number(m[2]) : 0;
	};
	return said(b.name) - said(a.name) || b.updated_at - a.updated_at;
}

/** What's coming up from `today` on, by course, soonest first. */
export async function upcoming(site: Database, index: Database, today: string): Promise<Map<string, Upcoming[]>> {
	const read = new Map((await index.prepare('SELECT file_id, course, dates FROM course_dates').all<{ file_id: string; course: string; dates: string }>()).results.map((r) => [r.file_id, r]));
	const latest = new Map<string, Plan>();
	for (const p of (await plans(site, index)).filter((p) => read.has(p.id)).sort(newer)) {
		const key = `${read.get(p.id)!.course} ${planKind(p.name)}`;
		if (!latest.has(key)) latest.set(key, p);
	}
	const out = new Map<string, Upcoming[]>();
	for (const p of latest.values()) {
		const { course, dates } = read.get(p.id)!;
		const list = out.get(course) ?? [];
		for (const d of JSON.parse(dates) as CourseDate[]) {
			if (d.day < today) continue;
			// The syllabus and Canvas both have it: once, with the time if either knows it.
			const words = d.title.toLowerCase().match(/\p{L}{4,}/gu) ?? [];
			const same = list.find((x) => x.day === d.day && (x.kind === d.kind || words.some((w) => x.title.toLowerCase().includes(w))));
			if (same) same.time ||= d.time;
			else list.push({ ...d, file: p.id });
		}
		out.set(course, list);
	}
	for (const list of out.values()) list.sort((a, b) => (a.day + a.time < b.day + b.time ? -1 : 1));
	return out;
}
