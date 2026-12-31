/** What's kept per file: where a recording was left (places.svelte.ts), how a table is plotted (plot/). */

/**
 * The file behind one of Cosmo's download addresses, to remember something about it. `mine`: a file
 * of Ryan's in Cosmo, not one that a link shows or that's on the rig's disks.
 */
export function fileAt(src: string): { key: string; mine: boolean } | null {
	const [path, query] = src.split('?');
	const q = new URLSearchParams(query);
	const found = (key: string | null, mine = false) => (key ? { key, mine } : null);
	switch (path.replace(/\/$/, '')) {
		case '/cosmo/api': return q.get('action') === 'download' ? found(q.get('id'), true) : null;
		case '/cosmo/api/key': return found(q.get('file'));
		case '/cosmo/rig/api': return q.get('op') === 'file' ? found(q.get('path')) : null;
	}
	return null;
}

/** What a browser keeps about files with one more, and without the oldest once there are too many. */
export function withNewest<T extends { at: number }>(all: Record<string, T>, key: string, value: T, max = 100): Record<string, T> {
	const rest = Object.entries(all).filter(([k]) => k !== key).sort(([, a], [, b]) => b.at - a.at);
	return Object.fromEntries([[key, value], ...rest.slice(0, max - 1)]);
}
