export type NoteDomain = 'classes' | 'tools' | 'personal';

export type NoteKind =
	| 'overview'
	| 'lecture'
	| 'homework'
	| 'topic'
	| 'crib'
	| 'tool'
	| 'report'
	| 'tab'
	| 'career'
	| 'plan';

export type NoteSortMode = 'smart' | 'recent' | 'alpha';

export interface NoteSummaryItem {
	path: string;
	course: string;
	title: string;
	sha256: string;
	size_bytes: number;
	updated_at: number;
	doc_date?: string;
	tags?: string[];
}

export interface CourseMeta {
	key: string;
	code: string;
	name: string;
	domain: NoteDomain;
	accent: 'purple' | 'cyan' | 'green' | 'yellow' | 'orange' | 'red' | 'muted';
	order: number;
}

export interface ClassifiedNote {
	note: NoteSummaryItem;
	domain: NoteDomain;
	courseKey: string;
	subfolderKey: string;
	subfolderLabel: string;
	subfolderOrder: number;
	kind: NoteKind;
	kindLabel: string;
	displayRel: string;
	vaultDisplayPath: string;
	isIndex: boolean;
}

export interface SubfolderGroup {
	key: string;
	label: string;
	order: number;
	items: ClassifiedNote[];
}

export interface CourseSectionGroup {
	meta: CourseMeta;
	totalCount: number;
	subfolders: SubfolderGroup[];
}

export interface DomainSectionGroup {
	domain: NoteDomain;
	label: string;
	totalCount: number;
	courses: CourseSectionGroup[];
}

export interface FrontmatterMeta {
	title: string;
	date: string;
	tags: string[];
	course: string;
}

export const COURSE_CATALOG: Record<string, CourseMeta> = {
	quantum: {
		key: 'quantum',
		code: 'EECS 498',
		name: 'Quantum Photonics',
		domain: 'classes',
		accent: 'purple',
		order: 1
	},
	physics: {
		key: 'physics',
		code: 'PHYSICS 240',
		name: 'Electricity & Magnetism',
		domain: 'classes',
		accent: 'cyan',
		order: 2
	},
	stats: {
		key: 'stats',
		code: 'STATS 412',
		name: 'Probability & Statistics',
		domain: 'classes',
		accent: 'green',
		order: 3
	},
	german: {
		key: 'german',
		code: 'GERMAN 375',
		name: 'Celtic & Nordic Mythology',
		domain: 'classes',
		accent: 'yellow',
		order: 4
	},
	eecs280: {
		key: 'eecs280',
		code: 'EECS 280',
		name: 'Programming & Data Structures',
		domain: 'classes',
		accent: 'orange',
		order: 5
	},
	'auto-suite': {
		key: 'auto-suite',
		code: 'AUTO SUITE',
		name: 'Automation Tools & Reports',
		domain: 'tools',
		accent: 'red',
		order: 20
	},
	backpack: {
		key: 'backpack',
		code: 'BACKPACK',
		name: 'Degree Plans & Flowcharts',
		domain: 'personal',
		accent: 'cyan',
		order: 30
	},
	career: {
		key: 'career',
		code: 'CAREER',
		name: 'Portfolio & Cover Letters',
		domain: 'personal',
		accent: 'green',
		order: 31
	}
};

export const DOMAIN_LABELS: Record<NoteDomain, string> = {
	classes: 'UMich Classes',
	tools: 'Auto Suite & Docs',
	personal: 'Planning & Career'
};

export const VAULT_ROOT_PREFIXES = ['Auto Suite/', 'backpack/', 'career/'] as const;
export const VAULT_ROOT_FILES = new Set(['Home.md', 'AGENTS.md']);

export function getCourseMeta(courseSlug: string): CourseMeta {
	const key = (courseSlug || 'general').trim().toLowerCase();
	if (COURSE_CATALOG[key]) return COURSE_CATALOG[key];
	if (key === 'general' || key === 'index') {
		return {
			key: 'auto-suite',
			code: 'AUTO SUITE',
			name: 'Automation Tools & Reports',
			domain: 'tools',
			accent: 'red',
			order: 20
		};
	}
	return {
		key,
		code: key.toUpperCase(),
		name: key.replace(/[-_]+/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()),
		domain: 'classes',
		accent: 'muted',
		order: 15
	};
}

/**
 * Validate and normalize a note path for both web API and local Obsidian sync-back.
 * Rejects path traversal, dotfiles, hidden dirs, and non-markdown extensions.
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
	return segments.join('/');
}

/**
 * Infer canonical `course` bucket from a normalized note path.
 */
export function inferCourseFromPath(normPath: string): string {
	if (VAULT_ROOT_FILES.has(normPath) || normPath === 'INDEX.md' || normPath.startsWith('Auto Suite/')) {
		return 'auto-suite';
	}
	if (normPath.startsWith('backpack/')) return 'backpack';
	if (normPath.startsWith('career/')) return 'career';
	const first = normPath.split('/')[0] || 'general';
	return first.toLowerCase();
}

/**
 * Display the true path inside `/home/ryan/obsidian/umich/`.
 */
export function toVaultDisplayPath(notePath: string): string {
	if (
		VAULT_ROOT_FILES.has(notePath) ||
		VAULT_ROOT_PREFIXES.some((prefix) => notePath.startsWith(prefix))
	) {
		return notePath;
	}
	return `classes/${notePath}`;
}

/**
 * Extract lightweight YAML frontmatter metadata (title, date, tags, course) and fallback H1 title.
 */
export function extractFrontmatterMeta(markdown: string, fallbackStem = 'Untitled'): FrontmatterMeta {
	const text = (markdown || '').replace(/\r\n/g, '\n');
	let title = '';
	let date = '';
	let course = '';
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

	const uniqueTags = Array.from(new Set(tags.map((t) => t.toLowerCase()))).slice(0, 12);

	return {
		title: title || fallbackStem.replace(/_/g, ' '),
		date,
		tags: uniqueTags,
		course
	};
}

function titleCaseSegment(seg: string): string {
	return seg
		.replace(/[-_]+/g, ' ')
		.replace(/\b\w/g, (m) => m.toUpperCase());
}

export function classifyNote(note: NoteSummaryItem): ClassifiedNote {
	const p = note.path;
	const pLow = p.toLowerCase();
	const courseKey =
		note.course && note.course !== 'general'
			? note.course.toLowerCase()
			: inferCourseFromPath(p);
	const meta = getCourseMeta(courseKey);
	const vaultDisplayPath = toVaultDisplayPath(p);
	const fileName = p.split('/').pop() || p;
	const stem = fileName.replace(/\.md$/i, '');
	const stemLow = stem.toLowerCase();

	// Auto Suite & root vault docs
	if (meta.key === 'auto-suite') {
		if (p.startsWith('Auto Suite/Tools/')) {
			return {
				note,
				domain: 'tools',
				courseKey: meta.key,
				subfolderKey: 'tools',
				subfolderLabel: 'Tools',
				subfolderOrder: 1,
				kind: 'tool',
				kindLabel: 'tool',
				displayRel: p.slice('Auto Suite/Tools/'.length),
				vaultDisplayPath,
				isIndex: false
			};
		}
		if (p.startsWith('Auto Suite/Reports/')) {
			return {
				note,
				domain: 'tools',
				courseKey: meta.key,
				subfolderKey: 'reports',
				subfolderLabel: 'Reports & Benchmarks',
				subfolderOrder: 2,
				kind: 'report',
				kindLabel: 'report',
				displayRel: p.slice('Auto Suite/Reports/'.length),
				vaultDisplayPath,
				isIndex: false
			};
		}
		if (p.startsWith('Auto Suite/Guitar Tabs/')) {
			return {
				note,
				domain: 'tools',
				courseKey: meta.key,
				subfolderKey: 'tabs',
				subfolderLabel: 'Guitar Tabs',
				subfolderOrder: 3,
				kind: 'tab',
				kindLabel: 'tab',
				displayRel: p.slice('Auto Suite/Guitar Tabs/'.length),
				vaultDisplayPath,
				isIndex: false
			};
		}
		return {
			note,
			domain: 'tools',
			courseKey: meta.key,
			subfolderKey: 'hub',
			subfolderLabel: 'Vault Hub & Docs',
			subfolderOrder: 0,
			kind: 'overview',
			kindLabel: 'hub',
			displayRel: p.replace(/^Auto Suite\//, ''),
			vaultDisplayPath,
			isIndex: stemLow === 'home' || stemLow === 'auto hub' || stemLow === 'index'
		};
	}

	// Career
	if (meta.key === 'career') {
		if (pLow.startsWith('career/cover letters/')) {
			return {
				note,
				domain: 'personal',
				courseKey: 'career',
				subfolderKey: 'cover-letters',
				subfolderLabel: 'Cover Letters',
				subfolderOrder: 1,
				kind: 'career',
				kindLabel: 'cover letter',
				displayRel: p.slice('career/cover letters/'.length),
				vaultDisplayPath,
				isIndex: false
			};
		}
		return {
			note,
			domain: 'personal',
			courseKey: 'career',
			subfolderKey: 'general',
			subfolderLabel: 'Notes & Prep',
			subfolderOrder: 0,
			kind: 'career',
			kindLabel: 'career',
			displayRel: p.replace(/^career\//i, ''),
			vaultDisplayPath,
			isIndex: stemLow === 'portfolio'
		};
	}

	// Backpack / Academic Planning
	if (meta.key === 'backpack') {
		return {
			note,
			domain: 'personal',
			courseKey: 'backpack',
			subfolderKey: 'plans',
			subfolderLabel: 'Degree Guides & Plans',
			subfolderOrder: 0,
			kind: 'plan',
			kindLabel: 'plan',
			displayRel: p.replace(/^backpack\//i, ''),
			vaultDisplayPath,
			isIndex: stemLow === 'graduation plan'
		};
	}

	// Academic Class folders: `<course>/<sub?>/<file>.md`
	const parts = p.split('/');
	const subDir = parts.length >= 3 ? parts[1].toLowerCase() : '';
	const rest = parts.length >= 2 ? parts.slice(1).join('/') : p;

	if (subDir === 'notes') {
		return {
			note,
			domain: 'classes',
			courseKey: meta.key,
			subfolderKey: 'notes',
			subfolderLabel: 'Lecture Notes',
			subfolderOrder: 1,
			kind: 'lecture',
			kindLabel: 'lecture',
			displayRel: parts.slice(2).join('/'),
			vaultDisplayPath,
			isIndex: false
		};
	}

	if (subDir === 'homework') {
		return {
			note,
			domain: 'classes',
			courseKey: meta.key,
			subfolderKey: 'homework',
			subfolderLabel: 'Homework & Exams',
			subfolderOrder: 2,
			kind: 'homework',
			kindLabel: 'hw / exam',
			displayRel: parts.slice(2).join('/'),
			vaultDisplayPath,
			isIndex: false
		};
	}

	if (subDir === 'topics') {
		return {
			note,
			domain: 'classes',
			courseKey: meta.key,
			subfolderKey: 'topics',
			subfolderLabel: 'Topic Hubs',
			subfolderOrder: 3,
			kind: 'topic',
			kindLabel: 'topic',
			displayRel: parts.slice(2).join('/'),
			vaultDisplayPath,
			isIndex: false
		};
	}

	if (subDir) {
		return {
			note,
			domain: 'classes',
			courseKey: meta.key,
			subfolderKey: subDir,
			subfolderLabel: titleCaseSegment(parts[1]),
			subfolderOrder: 4,
			kind: 'lecture',
			kindLabel: subDir,
			displayRel: parts.slice(2).join('/'),
			vaultDisplayPath,
			isIndex: false
		};
	}

	const isCrib = /crib|roadmap|notecard|formula|template|ci mean/i.test(stem);
	const isIndex =
		stemLow === meta.key ||
		stemLow === meta.code.toLowerCase() ||
		stemLow === 'index' ||
		stemLow === 'eecs 280';

	return {
		note,
		domain: 'classes',
		courseKey: meta.key,
		subfolderKey: 'overview',
		subfolderLabel: 'Overview & Crib Sheets',
		subfolderOrder: 0,
		kind: isCrib ? 'crib' : 'overview',
		kindLabel: isCrib ? 'crib sheet' : 'overview',
		displayRel: rest,
		vaultDisplayPath,
		isIndex
	};
}

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function compareClassifiedNotes(
	a: ClassifiedNote,
	b: ClassifiedNote,
	sortMode: NoteSortMode
): number {
	if (sortMode === 'recent') {
		if (b.note.updated_at !== a.note.updated_at) {
			return b.note.updated_at - a.note.updated_at;
		}
		return naturalCollator.compare(a.displayRel, b.displayRel);
	}

	if (sortMode === 'alpha') {
		return naturalCollator.compare(a.note.title || a.displayRel, b.note.title || b.displayRel);
	}

	// Smart mode: Index notes first, then Crib Sheets, then natural numeric order
	if (a.isIndex !== b.isIndex) return a.isIndex ? -1 : 1;
	if (a.kind === 'crib' && b.kind !== 'crib') return -1;
	if (b.kind === 'crib' && a.kind !== 'crib') return 1;

	// Within lecture notes: put dated `lecture_YYYY_MM_DD` after numbered `Lecture 1..N` or sorted naturally by date
	const aDated = /^lecture_\d{4}_\d{2}_\d{2}/i.test(a.displayRel);
	const bDated = /^lecture_\d{4}_\d{2}_\d{2}/i.test(b.displayRel);
	if (aDated !== bDated) return aDated ? 1 : -1;
	if (aDated && bDated) {
		return b.displayRel.localeCompare(a.displayRel);
	}

	return naturalCollator.compare(a.displayRel, b.displayRel);
}

export interface BuildTreeOptions {
	domainFilter?: 'all' | NoteDomain;
	kindFilter?: 'all' | 'lecture' | 'homework' | 'topic' | 'crib' | 'starred';
	tagFilter?: string;
	quickFilter?: string;
	sortMode?: NoteSortMode;
	starredPaths?: ReadonlySet<string>;
}

export interface OrganizedTreeResult {
	domains: DomainSectionGroup[];
	flatOrdered: ClassifiedNote[];
	allTags: Array<{ tag: string; count: number }>;
	totalMatched: number;
}

export function buildOrganizedTree(
	notes: NoteSummaryItem[],
	opts: BuildTreeOptions = {}
): OrganizedTreeResult {
	const domainFilter = opts.domainFilter || 'all';
	const kindFilter = opts.kindFilter || 'all';
	const tagFilter = (opts.tagFilter || '').trim().toLowerCase();
	const quickFilter = (opts.quickFilter || '').trim().toLowerCase();
	const sortMode = opts.sortMode || 'smart';
	const starredPaths = opts.starredPaths || new Set<string>();

	const tagCounts = new Map<string, number>();
	const classifiedAll = notes.map((n) => {
		for (const t of n.tags || []) {
			const tl = t.toLowerCase();
			tagCounts.set(tl, (tagCounts.get(tl) || 0) + 1);
		}
		return classifyNote(n);
	});

	const filtered = classifiedAll.filter((item) => {
		if (domainFilter !== 'all' && item.domain !== domainFilter) return false;
		if (kindFilter === 'starred') {
			if (!starredPaths.has(item.note.path)) return false;
		} else if (kindFilter === 'crib') {
			if (item.kind !== 'crib' && item.kind !== 'overview') return false;
		} else if (kindFilter !== 'all' && item.kind !== kindFilter) {
			return false;
		}
		if (tagFilter) {
			const noteTags = (item.note.tags || []).map((t) => t.toLowerCase());
			if (!noteTags.includes(tagFilter)) return false;
		}
		if (quickFilter) {
			const meta = getCourseMeta(item.courseKey);
			const hay = `${item.note.title} ${item.note.path} ${meta.code} ${meta.name} ${(item.note.tags || []).join(' ')}`.toLowerCase();
			if (!hay.includes(quickFilter)) return false;
		}
		return true;
	});

	const domainOrder: NoteDomain[] = ['classes', 'tools', 'personal'];
	const domainMap = new Map<NoteDomain, Map<string, Map<string, SubfolderGroup>>>();

	for (const item of filtered) {
		if (!domainMap.has(item.domain)) domainMap.set(item.domain, new Map());
		const cMap = domainMap.get(item.domain)!;
		if (!cMap.has(item.courseKey)) cMap.set(item.courseKey, new Map());
		const sMap = cMap.get(item.courseKey)!;
		if (!sMap.has(item.subfolderKey)) {
			sMap.set(item.subfolderKey, {
				key: item.subfolderKey,
				label: item.subfolderLabel,
				order: item.subfolderOrder,
				items: []
			});
		}
		sMap.get(item.subfolderKey)!.items.push(item);
	}

	const domains: DomainSectionGroup[] = [];
	const flatOrdered: ClassifiedNote[] = [];

	for (const dom of domainOrder) {
		const cMap = domainMap.get(dom);
		if (!cMap || cMap.size === 0) continue;

		const courses: CourseSectionGroup[] = [];
		let domTotal = 0;

		const sortedCourseKeys = Array.from(cMap.keys()).sort((a, b) => {
			const ma = getCourseMeta(a);
			const mb = getCourseMeta(b);
			if (ma.order !== mb.order) return ma.order - mb.order;
			return ma.code.localeCompare(mb.code);
		});

		for (const cKey of sortedCourseKeys) {
			const sMap = cMap.get(cKey)!;
			const subfolders = Array.from(sMap.values()).sort((a, b) => {
				if (a.order !== b.order) return a.order - b.order;
				return a.label.localeCompare(b.label);
			});

			let courseTotal = 0;
			for (const sf of subfolders) {
				sf.items.sort((a, b) => compareClassifiedNotes(a, b, sortMode));
				courseTotal += sf.items.length;
				flatOrdered.push(...sf.items);
			}
			domTotal += courseTotal;

			courses.push({
				meta: getCourseMeta(cKey),
				totalCount: courseTotal,
				subfolders
			});
		}

		domains.push({
			domain: dom,
			label: DOMAIN_LABELS[dom],
			totalCount: domTotal,
			courses
		});
	}

	const allTags = Array.from(tagCounts.entries())
		.map(([tag, count]) => ({ tag, count }))
		.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));

	return {
		domains,
		flatOrdered,
		allTags,
		totalMatched: filtered.length
	};
}

export function getPrevNextNotes(
	flatOrdered: ClassifiedNote[],
	currentPath: string
): { prev: ClassifiedNote | null; next: ClassifiedNote | null } {
	const idx = flatOrdered.findIndex((c) => c.note.path === currentPath);
	if (idx === -1) return { prev: null, next: null };
	const cur = flatOrdered[idx];
	const prevCand = idx > 0 ? flatOrdered[idx - 1] : null;
	const nextCand = idx < flatOrdered.length - 1 ? flatOrdered[idx + 1] : null;
	return {
		prev: prevCand && prevCand.courseKey === cur.courseKey ? prevCand : null,
		next: nextCand && nextCand.courseKey === cur.courseKey ? nextCand : null
	};
}

export const NEW_NOTE_FOLDER_PRESETS = [
	{ label: 'EECS 498 — Lecture Notes', prefix: 'quantum/notes/' },
	{ label: 'EECS 498 — Homework', prefix: 'quantum/homework/' },
	{ label: 'EECS 498 — Topic Hubs', prefix: 'quantum/topics/' },
	{ label: 'PHYSICS 240 — Lecture Notes', prefix: 'physics/notes/' },
	{ label: 'PHYSICS 240 — Homework', prefix: 'physics/homework/' },
	{ label: 'PHYSICS 240 — Topic Hubs', prefix: 'physics/topics/' },
	{ label: 'STATS 412 — Lecture Notes', prefix: 'stats/notes/' },
	{ label: 'STATS 412 — Homework', prefix: 'stats/homework/' },
	{ label: 'STATS 412 — Topic Hubs', prefix: 'stats/topics/' },
	{ label: 'GERMAN 375 — Lecture Notes', prefix: 'german/notes/' },
	{ label: 'GERMAN 375 — Homework', prefix: 'german/homework/' },
	{ label: 'EECS 280 — Course Folder', prefix: 'eecs280/' },
	{ label: 'Auto Suite — Reports', prefix: 'Auto Suite/Reports/' },
	{ label: 'Auto Suite — Tools', prefix: 'Auto Suite/Tools/' },
	{ label: 'Backpack — Degree Plans', prefix: 'backpack/' },
	{ label: 'Career — General', prefix: 'career/' },
	{ label: 'Career — Cover Letters', prefix: 'career/cover letters/' }
] as const;
