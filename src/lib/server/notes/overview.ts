/**
 * What's open in each course, for Ryan in Cosmo's Notes: recordings nobody made notes of, photos of
 * pages that couldn't be filed, exams coming up (dates.ts) and what was said about them (examTalk.ts), and how far each
 * recording was played. Everything is worked out from what is there, so nothing has to be ticked off.
 */
import { stateOf, type Place } from '../../cosmo/playback.ts';
import { guessLecture } from '../../notes/lecture.ts';
import { folderPaths } from '../cosmo/folderPaths.ts';
import { keptPlaces, type Kept } from '../cosmo/playback.ts';
import type { Upcoming } from './dates.ts';
import { examTalk } from './examTalk.ts';
import { noteCourses, type ReadPage } from './jobs.ts';
import { recordingNotes } from './recordings.ts';

export interface CourseOverview {
	recordings: number;
	/** Those without notes. `waiting`: the rig has them in line already. */
	without: Array<{ id: string; name: string; waiting: boolean }>;
	/** The folder in Cosmo most of those are in. */
	folder: string;
	photos: number;
	next: Upcoming[];
	/** Exams that are over, those that something was said about. */
	over: Upcoming[];
	/** Remarks about an exam whose date isn't known. */
	about: number;
}

/** A recording to go on with. */
export interface GoOn {
	id: string;
	name: string;
	course: string;
	place: Place;
}
/** Started in the last three weeks, and long enough to be a lecture: not a song or a voice note. */
const goesOn = (p: Kept, now: number) => !p.off && p.at > now - 21 * 86_400_000 && Math.max(p.position, p.length) >= 600 && stateOf(p) === 'started';

export interface Overview {
	courses: Record<string, CourseOverview>;
	/** Photos nobody could place. */
	photos: number;
	/** The last few, newest first. */
	goOn: GoOn[];
	/** How far each recording was played, by its id and by the path of its note. */
	places: Record<string, Place>;
}

export async function courseOverview(dbs: { site: Database; index: Database }, now: number): Promise<Overview> {
	const { courses } = await noteCourses(dbs.index);
	const out: Record<string, CourseOverview> = Object.fromEntries(Object.keys(courses).map((c) => [c, { recordings: 0, without: [], folder: '', photos: 0, next: [], over: [], about: 0 }]));

	const [files, folders, notesOf, pages, talk, kept, lectures] = await Promise.all([
		dbs.site
			.prepare("SELECT id, name, folder_id FROM drive_files WHERE trashed_at = 0 AND (mime_type LIKE 'video/%' OR mime_type LIKE 'audio/%') ORDER BY name")
			.all<{ id: string; name: string; folder_id: string }>()
			.then((r) => r.results),
		folderPaths(dbs.site),
		recordingNotes(dbs),
		dbs.site
			.prepare("SELECT course_hint, summary FROM note_uploads WHERE status IN ('waiting', 'error')")
			.all<{ course_hint: string; summary: string }>()
			.then((r) => r.results),
		examTalk(dbs, courses),
		keptPlaces(dbs.site),
		dbs.index
			.prepare("SELECT path, course, title, recording FROM notes WHERE recording != ''")
			.all<{ path: string; course: string; title: string; recording: string }>()
			.then((r) => r.results)
	]);
	const noteOf = new Map(lectures.map((n) => [n.recording, n]));
	const goOn: GoOn[] = [];

	const inFolder = new Map<string, Map<string, number>>();
	for (const f of files) {
		const { course, date } = guessLecture(`${folders.get(f.folder_id) ?? ''}/${f.name}`, courses);
		const place = kept.get(f.id);
		const note = noteOf.get(f.id);
		if (place && goesOn(place, now)) goOn.push({ id: f.id, name: note?.title ?? f.name.replace(/\.\w{2,4}$/, ''), course: note?.course ?? course, place });
		const c = out[course];
		if (!c) continue;
		c.recordings++;
		const state = notesOf(f, course, date);
		if (state === 'done') continue;
		c.without.push({ id: f.id, name: f.name, waiting: state === 'waiting' });
		const seen = inFolder.get(course) ?? new Map<string, number>();
		inFolder.set(course, seen.set(f.folder_id, (seen.get(f.folder_id) ?? 0) + 1));
	}
	for (const [course, seen] of inFolder) out[course].folder = [...seen].sort((a, b) => b[1] - a[1])[0][0];

	let photos = 0;
	for (const p of pages) {
		let course = p.course_hint;
		try {
			course ||= (JSON.parse(p.summary) as ReadPage).course;
		} catch {
			// it couldn't be read
		}
		if (out[course]) out[course].photos++;
		else photos++;
	}
	// The day it is in Ann Arbor, not in Greenwich.
	const today = new Date(now).toLocaleDateString('en-CA', { timeZone: 'America/Detroit' });
	for (const [course, exams] of talk) {
		const c = out[course];
		if (!c) continue;
		for (const { exam, said } of exams) {
			if (!exam) c.about = said.length;
			else if (exam.day >= today) c.next.push(said.length ? { ...exam, said: said.length } : exam);
			else if (said.length) c.over.push({ ...exam, said: said.length });
		}
	}
	return {
		courses: out,
		photos,
		goOn: goOn.sort((a, b) => b.place.at - a.place.at).slice(0, 3),
		places: Object.fromEntries([...kept, ...lectures.flatMap((n): Array<[string, Place]> => (kept.has(n.recording) ? [[n.path, kept.get(n.recording)!]] : []))])
	};
}
