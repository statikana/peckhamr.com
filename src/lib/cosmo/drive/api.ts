/** Cosmo's API as its page uses it. */
import type { FolderContents } from '../folderSummary';
import type { Place } from '../playback';

export interface DriveFolder {
	id: string;
	parent_id: string;
	name: string;
	starred: number;
	trashed_at: number;
	updated_at: number;
	share_token?: string;
	/** Direct contents, for the one-line summary (not in the trash view). */
	contents?: FolderContents | null;
}
export interface DriveFile {
	id: string;
	folder_id: string;
	name: string;
	mime_type: string;
	size_bytes: number;
	starred: number;
	description: string;
	trashed_at: number;
	updated_at: number;
	share_token?: string;
	/** How far a recording was played. */
	place?: Place;
	/** In a search: the words around the match, and where it is ("p. 12"; a page, slide or second). */
	match_snippet?: string;
	match_place?: string;
	match_at?: number;
	text_source?: string;
}
/** The same file somewhere else in Cosmo (server/cosmo/duplicates.ts). */
export interface Twin {
	id: string;
	name: string;
	folder_id: string;
}
export interface SharedClipboard {
	text: string;
	updated_at: number;
}
export interface Storage {
	used_bytes: number;
	file_count: number;
	trash_count: number;
	quota_bytes: number;
}
export type Toast = (msg: string, kind?: 'ok' | 'err' | 'info') => void;

/** POSTs an action and throws with the server's message if it fails. */
export async function driveAction<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
	const res = await fetch('/cosmo/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
	const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
	if (!res.ok || data.ok === false) throw new Error(data.error || `The site answered ${res.status}`);
	return data as T;
}

export const fileUrl = (f: { id: string; updated_at?: number }, download = false) =>
	`/cosmo/api?action=download&id=${encodeURIComponent(f.id)}${download ? '&download=1' : f.updated_at ? `&v=${f.updated_at}` : ''}`;

/** "Homelab/archive" for every folder, for pickers. */
export function folderPaths(folders: Array<{ id: string; parent_id: string; name: string }>): Array<{ id: string; path: string }> {
	const byId = new Map(folders.map((f) => [f.id, f]));
	const path = (id: string, depth = 0): string => {
		const f = byId.get(id);
		if (!f || depth > 60) return '';
		const up = path(f.parent_id, depth + 1);
		return up ? `${up}/${f.name}` : f.name;
	};
	return folders.map((f) => ({ id: f.id, path: path(f.id) })).sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
}

/** Splits a snippet into plain and highlighted runs for the current query. */
export function highlightParts(raw: string, q: string): Array<{ t: string; hit: boolean }> {
	const needle = q.trim().toLowerCase();
	// The server cuts a fixed window, so drop the partial words at either end (never the hit itself).
	let snippet = raw;
	const found = raw.toLowerCase().indexOf(needle);
	if (raw.length >= 150 && found > 20) snippet = snippet.replace(/^\S*\s+/, '');
	if (raw.length >= 150 && found >= 0 && found + needle.length < raw.length - 20) snippet = snippet.replace(/\s+\S*$/, '');
	if (!needle) return [{ t: snippet, hit: false }];
	const parts: Array<{ t: string; hit: boolean }> = [];
	const lower = snippet.toLowerCase();
	let i = 0;
	for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, i)) {
		if (at > i) parts.push({ t: snippet.slice(i, at), hit: false });
		parts.push({ t: snippet.slice(at, at + needle.length), hit: true });
		i = at + needle.length;
	}
	if (i < snippet.length) parts.push({ t: snippet.slice(i), hit: false });
	return parts;
}

/** Clipboard images arrive as "image.png"; give them a sortable, unique name. */
export function pastedFile(blob: Blob, originalName = ''): File {
	const generic = !originalName || /^image\.(png|jpe?g|gif|webp|bmp)$/i.test(originalName);
	if (!generic && blob instanceof File) return blob;
	const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/\+.*$/, '');
	const d = new Date();
	const p = (n: number) => String(n).padStart(2, '0');
	const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
	return new File([blob], `Pasted ${stamp}.${ext}`, { type: blob.type });
}
