/** The class notes: which files are public, their courses, and the order they're listed in. */

export interface NoteSummaryItem {
	path: string;
	course: string;
	title: string;
	sha256: string;
	size_bytes: number;
	updated_at: number;
	doc_date?: string;
	tags?: string[];
	/** Anyone may read it. */
	public?: boolean;
}

export interface CourseMeta {
	key: string;
	code: string;
	name: string;
	accent: 'purple' | 'cyan' | 'green' | 'yellow' | 'orange' | 'red' | 'muted';
	order: number;
}

export interface FrontmatterMeta {
	title: string;
	date: string;
	tags: string[];
	course: string;
	/** The recording in Cosmo a lecture note is from. */
	recording: string;
	/** The day from which anyone may read it, or '' for never. */
	published: string;
}

export const COURSE_CATALOG: Record<string, CourseMeta> = {
	classes: {
		key: 'classes',
		code: 'ALL CLASSES',
		name: 'Master Class Index',
		accent: 'red',
		order: 0
	},
	quantum: {
		key: 'quantum',
		code: 'EECS 498',
		name: 'Quantum Photonics',
		accent: 'purple',
		order: 1
	},
	physics: {
		key: 'physics',
		code: 'PHYSICS 240',
		name: 'Electricity & Magnetism',
		accent: 'cyan',
		order: 2
	},
	stats: {
		key: 'stats',
		code: 'STATS 412',
		name: 'Probability & Statistics',
		accent: 'green',
		order: 3
	},
	german: {
		key: 'german',
		code: 'GERMAN 375',
		name: 'Celtic & Nordic Mythology',
		accent: 'yellow',
		order: 4
	},
	eecs280: {
		key: 'eecs280',
		code: 'EECS 280',
		name: 'Programming & Data Structures',
		accent: 'orange',
		order: 5
	}
};

const BLOCKED_ROOT_FILES = new Set(['home.md', 'agents.md']);
const BLOCKED_PREFIXES = ['auto suite/', 'backpack/', 'career/', 'tasknotes/'];
const BLOCKED_COURSES = new Set(['auto-suite', 'auto suite', 'backpack', 'career', 'tasknotes']);

/**
 * Return true iff a normalized note path belongs to Ryan's public class notes (`classes/`).
 * Explicitly blocks career, backpack, Auto Suite, TaskNotes, Home.md, and AGENTS.md.
 */
export function isAllowedClassNotePath(rawPath: string, course?: string): boolean {
	if (course && BLOCKED_COURSES.has(course.trim().toLowerCase())) {
		return false;
	}
	const clean = String(rawPath || '')
		.trim()
		.replace(/\\/g, '/')
		.replace(/^\/+/, '')
		.replace(/^classes\//i, '');
	if (!clean) return false;
	const low = clean.toLowerCase();
	if (BLOCKED_ROOT_FILES.has(low)) return false;
	if (BLOCKED_PREFIXES.some((prefix) => low.startsWith(prefix))) return false;
	return true;
}

export function getCourseMeta(courseSlug: string): CourseMeta {
	const key = (courseSlug || 'classes').trim().toLowerCase();
	if (COURSE_CATALOG[key]) return COURSE_CATALOG[key];
	if (key === 'general' || key === 'index') return COURSE_CATALOG.classes;
	return {
		key,
		code: key.toUpperCase(),
		name: key.replace(/[-_]+/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()),
		accent: 'muted',
		order: 15
	};
}

/**
 * Validate and normalize a class note path for both web API and local Obsidian sync-back.
 * Rejects path traversal, dotfiles, non-markdown files, and non-class folders (career, backpack, Auto Suite).
 */
export function normalizeNotePath(rawPath: string): string | null {
	let p = String(rawPath || '')
		.trim()
		.replace(/\\/g, '/')
		.replace(/^\/+/, '');
	if (p.startsWith('classes/')) {
		p = p.slice('classes/'.length);
	}
	if (!p || !p.toLowerCase().endsWith('.md')) return null;
	if (p.includes('\0') || p.includes('//')) return null;

	const segments = p.split('/');
	for (const seg of segments) {
		if (!seg || seg === '.' || seg === '..') return null;
		if (seg.startsWith('.')) return null;
		if (/[<>:"|?*]/.test(seg)) return null;
	}
	const normalized = segments.join('/');
	if (!isAllowedClassNotePath(normalized)) return null;
	return normalized;
}

/**
 * Infer canonical `course` bucket from a normalized class note path.
 */
export function inferCourseFromPath(normPath: string): string {
	if (!normPath.includes('/')) return 'classes';
	return normPath.split('/')[0].toLowerCase();
}

/**
 * Extract lightweight YAML frontmatter metadata (title, date, tags, course) and fallback H1 title.
 */
export function extractFrontmatterMeta(markdown: string, fallbackStem = 'Untitled'): FrontmatterMeta {
	const text = (markdown || '').replace(/\r\n/g, '\n');
	let title = '';
	let date = '';
	let course = '';
	let recording = '';
	let published = '';
	const tags: string[] = [];

	let body = text;
	if (text.startsWith('---\n')) {
		const endFm = text.indexOf('\n---\n', 4);
		if (endFm !== -1) {
			const fmBlock = text.slice(4, endFm);
			body = text.slice(endFm + 5);
			const fmLines = fmBlock.split('\n');
			let inTagsList = false;

			for (const rawLine of fmLines) {
				const trimmed = rawLine.trim();
				if (!trimmed || trimmed.startsWith('#')) continue;

				if (inTagsList) {
					const li = rawLine.match(/^\s*-\s+(.+)$/);
					if (li) {
						const t = li[1].trim().replace(/^["'#]+|["']+$/g, '');
						if (t) tags.push(t);
						continue;
					} else {
						inTagsList = false;
					}
				}

				const kv = trimmed.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
				if (!kv) continue;
				const k = kv[1].toLowerCase();
				const v = kv[2].trim();

				if (k === 'title' && v) {
					title = v.replace(/^["']|["']$/g, '');
				} else if ((k === 'date' || k === 'created' || k === 'updated') && !date && v) {
					const dm = v.match(/(\d{4}-\d{2}-\d{2})/);
					date = dm ? dm[1] : v.replace(/^["']|["']$/g, '');
				} else if (k === 'course' && v) {
					course = v.replace(/^["']|["']$/g, '');
				} else if (k === 'published') {
					// A day, like a post's (blog/post.ts). Anything else leaves it private.
					published = /^["']?(\d{4}-\d{2}-\d{2})/.exec(v)?.[1] ?? '';
				} else if (k === 'recording' && v) {
					recording = v.replace(/^["']|["']$/g, '');
				} else if (k === 'tags' || k === 'tag') {
					if (!v) {
						inTagsList = true;
					} else if (v.startsWith('[') && v.endsWith(']')) {
						for (const item of v.slice(1, -1).split(',')) {
							const clean = item.trim().replace(/^["'#]+|["']+$/g, '');
							if (clean) tags.push(clean);
						}
					} else {
						for (const item of v.split(/[,\s]+/)) {
							const clean = item.trim().replace(/^["'#]+|["']+$/g, '');
							if (clean) tags.push(clean);
						}
					}
				}
			}
		}
	}

	if (!title) {
		for (const line of body.split('\n')) {
			const s = line.trim();
			if (s.startsWith('# ')) {
				title = s.slice(2).trim();
				break;
			}
		}
	}

	if (!date) {
		const pathDate = fallbackStem.match(/(\d{4})[_-](\d{2})[_-](\d{2})/);
		if (pathDate) date = `${pathDate[1]}-${pathDate[2]}-${pathDate[3]}`;
	}
	// Lecture notes say it under their title: *EECS 498 · 2026-10-26 · 01:20:00*
	date ||= /^\*[^*\n]*?\b(20\d{2}-\d{2}-\d{2})\b[^*\n]*\*[ \t]*$/m.exec(body.slice(0, 400))?.[1] ?? '';

	const uniqueTags = Array.from(new Set(tags.map((t) => t.toLowerCase()))).slice(0, 12);

	return {
		title: title || fallbackStem.replace(/_/g, ' '),
		date,
		tags: uniqueTags,
		course,
		recording,
		published
	};
}

export interface NoteGroup {
	label: string;
	notes: NoteSummaryItem[];
}
export interface CourseGroup {
	meta: CourseMeta;
	count: number;
	groups: NoteGroup[];
}

/** Folders inside a course, in the order they're most used. Others follow, by name. */
const FOLDERS: Record<string, string> = { '': 'Overview', notes: 'My notes', recordings: 'Lectures', homework: 'Homework and exams', topics: 'Topics' };
const order = Object.keys(FOLDERS);
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const folderOf = (path: string) => (path.split('/').length > 2 ? path.split('/')[1].toLowerCase() : '');
const DATED = /\/lecture_\d{4}_\d{2}_\d{2}/i;

export function groupNotes(notes: NoteSummaryItem[]): CourseGroup[] {
	const courses = new Map<string, Map<string, NoteSummaryItem[]>>();
	for (const n of notes) {
		const folders = courses.get(n.course) ?? new Map<string, NoteSummaryItem[]>();
		courses.set(n.course, folders);
		folders.set(folderOf(n.path), [...(folders.get(folderOf(n.path)) ?? []), n]);
	}
	const rank = (f: string) => (order.includes(f) ? order.indexOf(f) : order.length);
	return [...courses]
		.map(([course, folders]) => ({
			meta: getCourseMeta(course),
			count: [...folders.values()].reduce((n, f) => n + f.length, 0),
			groups: [...folders]
				.sort(([a], [b]) => rank(a) - rank(b) || collator.compare(a, b))
				.map(([f, list]) => ({
					label: FOLDERS[f] ?? f.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase()),
					// Named notes first, then the dated ones, newest on top.
					notes: list.sort((a, b) => Number(DATED.test(a.path)) - Number(DATED.test(b.path)) || (DATED.test(a.path) ? collator.compare(b.path, a.path) : collator.compare(a.path, b.path)))
				}))
		}))
		.sort((a, b) => a.meta.order - b.meta.order || collator.compare(a.meta.code, b.meta.code));
}

/** The notes before and after one, within its course. */
export function neighbours(groups: CourseGroup[], path: string): { prev?: NoteSummaryItem; next?: NoteSummaryItem } {
	for (const c of groups) {
		const all = c.groups.flatMap((g) => g.notes);
		const i = all.findIndex((n) => n.path === path);
		if (i >= 0) return { prev: all[i - 1], next: all[i + 1] };
	}
	return {};
}
