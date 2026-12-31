/** What the launcher (ToolLauncher.svelte) finds beyond its tools: files, notes and courses, and the places inside the apps. */
import type { ToolIconName } from './bloom/ToolIcon.svelte';
import { folderPaths } from './cosmo/drive/api.ts';
import { toHash, when } from './cosmo/rig/paths.ts';
import { publicHref } from './notes/client.ts';
import { getCourseMeta } from './notes/organization.ts';
import { aboutName } from './search/about.ts';
import type { Earlier } from './server/search/conversations.ts';

export interface Result {
	id: string;
	label: string;
	hint: string;
	icon: ToolIconName;
	/** Heading above the first result of its kind. */
	group?: string;
	/** On the right: the page it's on, a size, a course. */
	meta?: string;
	href?: string;
	/** Done when it's picked. What it gives back is where to go, if only that says. */
	action?: () => string | void;
}
export type Named = Result & { keywords: string };

/** Places inside the apps, only for the owner. They turn up when searched for, not among the tiles. */
export const PLACES: Named[] = [
	{ id: 'write', label: 'New post', hint: 'On the blog, about a project or anything', keywords: 'write blog', icon: 'blog', href: '/blog/write' },
	{ id: 'ask', label: 'Ask', hint: 'Questions about your notes and files', keywords: 'ai question answer model chat', icon: 'search', href: '/cosmo/#ask' },
	{ id: 'pages', label: 'Photos of pages', hint: 'Handwriting on its way into the notes', keywords: 'scan upload picture handwritten', icon: 'notes', href: '/cosmo/#pages' },
	{ id: 'recent', label: 'Recent files', hint: 'In Cosmo', keywords: 'latest new', icon: 'cosmo', href: '/cosmo/#recent' },
	{ id: 'starred', label: 'Starred files', hint: 'In Cosmo', keywords: 'favorites', icon: 'cosmo', href: '/cosmo/#starred' },
	{ id: 'trash', label: 'Trash', hint: 'In Cosmo', keywords: 'deleted restore', icon: 'cosmo', href: '/cosmo/#trash' },
	{ id: 'rig', label: "The rig's disks", hint: 'Read-only, over Tailscale', keywords: 'windows files browse', icon: 'terminal', href: '/cosmo/#rig' },
	{ id: 'storage', label: 'Storage', hint: 'What fills the disks', keywords: 'space disk full', icon: 'status', href: '/status/storage/' },
	{ id: 'log', label: 'Log', hint: 'Who did what, and what broke', keywords: 'activity history problems', icon: 'status', href: '/status/log/' },
	{ id: 'visitors', label: 'Visitors', hint: 'Who came to the site', keywords: 'stats analytics traffic', icon: 'status', href: '/status/visitors/' }
];

/** Something to ask rather than to look up: "why does ...", or anything with a question mark. */
export const isQuestion = (q: string) => /\?\s*$/.test(q) || (/^(who|what|when|where|which|why|how|is|are|do|does|did|can|could|should|explain|compare)\b/i.test(q.trim()) && q.trim().split(/\s+/).length > 2);

function size(bytes: number): string {
	const units = ['B', 'KB', 'MB', 'GB'];
	const i = bytes ? Math.min(3, Math.floor(Math.log2(bytes) / 10)) : 0;
	const n = bytes / 1024 ** i;
	return bytes ? `${n < 10 && i ? n.toFixed(1) : Math.round(n)} ${units[i]}` : '';
}

async function json<T>(url: string, signal: AbortSignal): Promise<T | null> {
	return fetch(url, { signal }).then((r) => (r.ok ? (r.json() as Promise<T>) : null), () => null);
}

async function files(q: string, signal: AbortSignal): Promise<Result[]> {
	const d = await json<{
		folders?: Array<{ id: string; name: string; parent_id: string }>;
		files?: Array<{ id: string; name: string; folder_id: string; size_bytes: number; match_snippet?: string; match_place?: string; match_at?: number }>;
		all_folders?: Array<{ id: string; name: string; parent_id: string }>;
	}>(`/cosmo/api?action=list&q=${encodeURIComponent(q)}`, signal);
	const paths = new Map(folderPaths(d?.all_folders ?? []).map((p) => [p.id, p.path]));
	const where = (id: string) => `In ${paths.get(id) || 'My Drive'}`;
	return [
		...(d?.folders ?? []).slice(0, 3).map((f) => ({ id: `folder:${f.id}`, label: f.name, meta: 'folder', hint: where(f.parent_id), icon: 'cosmo' as const, group: 'Files', href: `/cosmo/${toHash({ at: 'drive', folder: f.id })}` })),
		...(d?.files ?? []).slice(0, 7).map((f) => ({
			id: `file:${f.id}`,
			label: f.name,
			meta: f.match_place || size(f.size_bytes),
			hint: f.match_snippet || where(f.folder_id),
			icon: 'file' as const,
			group: 'Files',
			href: `/cosmo/${toHash({ at: 'file', id: f.id, spot: f.match_at })}`
		}))
	];
}

async function notes(q: string, signal: AbortSignal): Promise<Result[]> {
	const d = await json<{ hits?: Array<{ path: string; course: string; title: string; heading: string; snippet: string }> }>(`/notes/api?action=search&q=${encodeURIComponent(q)}`, signal);
	return (d?.hits ?? []).slice(0, 5).map((h) => ({ id: `note:${h.path}`, label: h.title, meta: getCourseMeta(h.course).code, hint: h.snippet, icon: 'notes', group: 'Notes', href: publicHref(h.path, h.heading) }));
}

async function courses(q: string, signal: AbortSignal): Promise<Result[]> {
	const d = await json<{ courses?: Array<{ code: string; title: string; credits: string }> }>(`/courses/api/courses?limit=4&q=${encodeURIComponent(q)}`, signal);
	return (d?.courses ?? []).slice(0, 4).map((c) => ({ id: `course:${c.code}`, label: c.code, meta: `${c.credits} cr`, hint: c.title, icon: 'courses', group: 'Courses', href: `/courses/?course=${encodeURIComponent(c.code)}` }));
}

/** What was asked before, with every word in the question or its answer. */
async function asked(q: string, signal: AbortSignal): Promise<Result[]> {
	const d = await json<{ asks?: Earlier[] }>(`/cosmo/api?action=asks&limit=3&q=${encodeURIComponent(q)}`, signal);
	return (d?.asks ?? []).map((a) => ({ id: `ask:${a.id}`, label: a.title, meta: when(a.at), hint: a.snippet || `About ${aboutName(a.about, a.about_name) || 'everything'}`, icon: 'search', group: 'Asked before', href: `/cosmo/${toHash({ at: 'ask', id: a.id })}` }));
}

/** Everything at once, so rows don't move under a finger as one answer after the other comes in. */
export async function searchEverything(q: string, owner: boolean, signal: AbortSignal): Promise<Result[]> {
	return (await Promise.all([owner ? files(q, signal) : [], notes(q, signal), courses(q, signal), owner ? asked(q, signal) : []])).flat();
}
