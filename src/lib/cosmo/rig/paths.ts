/** Small helpers shared by the rig browser's parts. */
export interface RigEntry {
	name: string;
	type: 'dir' | 'file' | 'link' | 'other';
	size: number;
	mtime: number;
	mode: number;
	dir?: boolean;
	target?: string;
	locked?: 'permission' | 'system' | 'secret';
}
export interface RigPlace {
	label: string;
	path: string;
	note?: string;
	online: boolean;
	size: number;
	used: number;
	free: number;
}

export const isDir = (e: RigEntry) => e.type === 'dir' || !!e.dir;
export const join = (dir: string, name: string) => (dir === '/' ? `/${name}` : `${dir}/${name}`);
export const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1) || '/';

/**
 * Where the app is, kept after the #. Browsers never send that part, so paths on the rig reach
 * neither Cloudflare nor the visit counter.
 *
 *   (nothing)  #folder=ID  #file=ID[&at=12: that page, or second]  #recent  #starred  #shared  #trash   Cosmo
 *   #notes     #notes=quantum/notes/x.md&h=Heading  #pages               class notes, and photos of pages
 *   #ask       #ask=ID (a conversation)  #ask&about=file:ID               Ask, about everything or one thing
 *   #rig       #/mnt/steam/Games                                         the rig's disks
 */
export type Place =
	| { at: 'drive'; folder: string }
	/** `spot`: the page or slide, or the second of a recording, to open it at. */
	| { at: 'file'; id: string; spot?: number }
	| { at: 'recent' | 'starred' | 'shared' | 'trash' }
	| { at: 'notes'; note?: string; heading?: string }
	/** Photos of pages on their way into the notes. */
	| { at: 'pages' }
	/** A conversation that was kept, or a new one, which can be about one thing (search/about.ts). */
	| { at: 'ask'; id?: string; about?: string }
	| { at: 'rig'; path: string };

export function toHash(p: Place): string {
	if (p.at === 'rig') return p.path ? `#${p.path.split('/').map(encodeURIComponent).join('/')}` : '#rig';
	if (p.at === 'drive') return p.folder ? `#folder=${encodeURIComponent(p.folder)}` : '#';
	if (p.at === 'notes') return p.note ? `#notes=${p.note.split('/').map(encodeURIComponent).join('/')}${p.heading ? `&h=${encodeURIComponent(p.heading)}` : ''}` : '#notes';
	if (p.at === 'ask') return p.id ? `#ask=${encodeURIComponent(p.id)}` : p.about ? `#ask&about=${encodeURIComponent(p.about)}` : '#ask';
	if (p.at === 'file') return `#file=${encodeURIComponent(p.id)}${p.spot ? `&at=${p.spot}` : ''}`;
	return `#${p.at}`;
}
export function fromHash(hash: string): Place {
	const h = hash.replace(/^#/, '');
	try {
		if (h.startsWith('/')) return { at: 'rig', path: decodeURIComponent(h) };
		if (h === 'rig') return { at: 'rig', path: '' };
		if (h === 'notes' || h === 'ask' || h === 'pages') return { at: h };
		if (h.startsWith('ask=')) return { at: 'ask', id: decodeURIComponent(h.slice(4)) };
		if (h.startsWith('ask&about=')) return { at: 'ask', about: decodeURIComponent(h.slice(10)) };
		if (h.startsWith('notes=')) {
			const [note, heading = ''] = h.slice(6).split('&h=').map(decodeURIComponent);
			return { at: 'notes', note, heading };
		}
		if (h === 'recent' || h === 'starred' || h === 'shared' || h === 'trash') return { at: h };
		if (h.startsWith('folder=')) return { at: 'drive', folder: decodeURIComponent(h.slice(7)) };
		if (h.startsWith('file=')) {
			const [id, spot] = h.slice(5).split('&at=');
			return { at: 'file', id: decodeURIComponent(id), ...(Number(spot) > 0 ? { spot: Math.floor(Number(spot)) } : {}) };
		}
	} catch {
		// a mangled address: start at the top
	}
	return { at: 'drive', folder: '' };
}

export function apiUrl(op: string, params: Record<string, string> = {}, paths: string[] = []): string {
	const q = new URLSearchParams({ op, ...params });
	for (const p of paths) q.append('path', p);
	return `/cosmo/rig/api?${q}`;
}

export function bytes(n: number): string {
	if (n < 1024) return `${n} B`;
	const units = ['KB', 'MB', 'GB', 'TB'];
	let i = -1;
	do {
		n /= 1024;
		i++;
	} while (n >= 1024 && i < units.length - 1);
	return `${n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`;
}
export function when(ms: number): string {
	if (!ms) return '';
	const d = new Date(ms);
	const sameYear = d.getFullYear() === new Date().getFullYear();
	return d.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export const LOCKED: Record<NonNullable<RigEntry['locked']>, string> = {
	permission: 'No permission to open this',
	system: 'A kernel folder, not files on disk',
	secret: 'Looks like a key, password or sign-in file, so it stays closed'
};

export type SortKey = 'name' | 'size' | 'mtime' | 'kind';
export function sortItems<T extends { entry: RigEntry }>(rows: T[], key: SortKey, up: boolean, sizeOf: (r: T) => number, kindOf: (name: string) => string): T[] {
	const byName = (a: T, b: T) => a.entry.name.localeCompare(b.entry.name, undefined, { numeric: true, sensitivity: 'base' });
	const cmp: Record<SortKey, (a: T, b: T) => number> = {
		name: byName,
		size: (a, b) => sizeOf(a) - sizeOf(b) || byName(b, a),
		mtime: (a, b) => a.entry.mtime - b.entry.mtime || byName(b, a),
		kind: (a, b) => kindOf(a.entry.name).localeCompare(kindOf(b.entry.name)) || byName(a, b)
	};
	const flip = up ? 1 : -1;
	return [...rows].sort((a, b) => {
		// Folders first, except by size, where the biggest thing should come first whatever it is.
		if (key !== 'size' && isDir(a.entry) !== isDir(b.entry)) return isDir(a.entry) ? -1 : 1;
		return cmp[key](a, b) * flip;
	});
}

/** Read a response of one JSON value per line, as the lines arrive. */
export async function* jsonLines<T>(res: Response): AsyncGenerator<T> {
	const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
	let rest = '';
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			const parts = (rest + value).split('\n');
			rest = parts.pop()!;
			for (const l of parts) if (l) yield JSON.parse(l) as T;
		}
		if (rest.trim()) yield JSON.parse(rest) as T;
	} finally {
		await reader.cancel().catch(() => {});
	}
}
