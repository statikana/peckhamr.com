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
export interface Row {
	path: string;
	entry: RigEntry;
}

export const isDir = (e: RigEntry) => e.type === 'dir' || !!e.dir;
export const join = (dir: string, name: string) => (dir === '/' ? `/${name}` : `${dir}/${name}`);
export const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1) || '/';

/** The open path lives after the #, which browsers never send: not to Cloudflare, not to the visit counter. */
export const toHash = (path: string) => `#${path.split('/').map(encodeURIComponent).join('/')}`;
export function fromHash(hash: string): string {
	try {
		const p = decodeURIComponent(hash.replace(/^#/, ''));
		return p.startsWith('/') ? p : '';
	} catch {
		return '';
	}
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
export function sortRows(rows: Row[], key: SortKey, up: boolean, sizeOf: (r: Row) => number, kindOf: (name: string) => string): Row[] {
	const byName = (a: Row, b: Row) => a.entry.name.localeCompare(b.entry.name, undefined, { numeric: true, sensitivity: 'base' });
	const cmp: Record<SortKey, (a: Row, b: Row) => number> = {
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
