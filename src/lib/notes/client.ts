/** Getting class notes from /notes/api, and their addresses. */
import type { NoteLinks } from '../cosmo/markdown';
import type { CourseOverview } from '../server/notes/overview';
import { makeResolver } from './links.ts';
import type { NoteSummaryItem } from './organization';
import { LECTURE_DATA, resolveNotePath } from './sections.ts';

export type Note = NoteSummaryItem & { content: string };
export interface NoteHit {
	path: string;
	course: string;
	title: string;
	heading: string;
	snippet: string;
}
export type NoteHref = (path: string, heading?: string) => string;

export async function api<T>(query: Record<string, string>, body?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
	const init: RequestInit = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' };
	const res = await fetch(`/notes/api?${new URLSearchParams(query)}`, { ...init, signal }).catch((err) => {
		throw signal?.aborted ? err : new Error('Can’t reach the notes. The rig may be off or restarting.');
	});
	const d = await res.json().catch(() => null);
	if (!d?.ok) throw new Error(d?.error || `The site answered ${res.status}`);
	return d as T;
}

export const loadNotes = () => api<{ notes: NoteSummaryItem[]; is_owner: boolean }>({ action: 'tree' });
export const loadNote = (path: string, signal?: AbortSignal) => api<{ note: Note }>({ action: 'note', path }, undefined, signal).then((d) => d.note);
export const findNotes = (q: string, signal?: AbortSignal) => api<{ hits: NoteHit[] }>({ action: 'search', q }, undefined, signal).then((d) => d.hits);

/** What's open in each course. Only for Ryan. */
export const loadOverview = () => api<{ courses: Record<string, CourseOverview>; photos: number }>({ action: 'overview' });

/** The public address of a note, which works for anyone. */
export const publicHref: NoteHref = (path, heading = '') => `/notes/?note=${encodeURIComponent(path)}${heading ? `#${encodeURIComponent(heading)}` : ''}`;

/** Turns the links and pictures of the note at `from` into addresses. */
export function linksFor(notes: NoteSummaryItem[], from: string, href: NoteHref): NoteLinks {
	const find = makeResolver(notes);
	return {
		link(target) {
			const to = find(target, from);
			return to && href(to.path, to.heading);
		},
		image(target) {
			const file = target.split('#')[0].trim();
			if (!/\.(png|jpe?g|gif|webp|svg|avif)$/i.test(file)) return null;
			const path = resolveNotePath(from, file.startsWith(LECTURE_DATA) ? `/${file}` : file);
			return path && `/notes/api?action=asset&path=${encodeURIComponent(path)}`;
		}
	};
}

/** Text cut up so the words of a search can be marked. */
export function markWords(text: string, q: string): Array<{ t: string; hit: boolean }> {
	const words = (q.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1);
	if (!words.length) return [{ t: text, hit: false }];
	return text.split(new RegExp(`((?<![\\p{L}\\p{N}])(?:${words.join('|')}))`, 'giu')).map((t, i) => ({ t, hit: i % 2 === 1 })).filter((p) => p.t);
}
