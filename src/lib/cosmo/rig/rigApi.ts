/** What the rig's part of the app shares: requests, and folders already seen this visit. */
import { apiUrl, type RigEntry, type RigPlace } from './paths';

export class RigError extends Error {
	readonly status: number;
	/** What the server wants first ('sign-in', 'tailscale'...), if it turned us away. */
	readonly needs: string;
	constructor(message: string, status: number, needs: string) {
		super(message);
		this.status = status;
		this.needs = needs;
	}
}

export async function ask<T>(url: string, signal?: AbortSignal): Promise<T> {
	const res = await fetch(url, { signal });
	const d = await res.json().catch(() => ({ error: 'The rig didn’t answer. It may be off or restarting.' }));
	if (!res.ok) throw new RigError(d.error || 'Something went wrong', res.status, d.needs ?? '');
	return d as T;
}

export const seen = new Map<string, RigEntry[]>();

/** For the tree, which is happy with a list from a moment ago. */
export async function loadEntries(path: string): Promise<RigEntry[]> {
	const had = seen.get(path);
	if (had) return had;
	const d = await ask<{ entries: RigEntry[] }>(apiUrl('list', {}, [path]));
	seen.set(path, d.entries);
	return d.entries;
}
export const loadPlaces = async () => (await ask<{ places: RigPlace[] }>(apiUrl('places'))).places;
