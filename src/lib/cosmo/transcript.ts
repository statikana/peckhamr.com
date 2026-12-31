/** What was said in a recording, beside its player (Recording.svelte). */

/** The second a line starts at, and the line. */
export type Cue = [number, string];
export interface Transcript {
	cues: Cue[];
	/** All of it as one text: what there is when the times aren't known. */
	text: string;
}

/** Where a recording's words are, or null: only Ryan's own files in Cosmo have them, not what a link shows or the rig's disks. */
export function transcriptUrl(src: string): string | null {
	const [path, query] = src.split('?');
	const q = new URLSearchParams(query);
	const id = q.get('id');
	return /^\/cosmo\/api\/?$/.test(path) && q.get('action') === 'download' && id ? `/cosmo/api?${new URLSearchParams({ action: 'transcript', id })}` : null;
}

/** The line being said at this second: the last one that has started. -1 before the first. */
export function lineAt(cues: Cue[], seconds: number): number {
	let [from, to] = [0, cues.length];
	while (from < to) {
		const mid = (from + to) >> 1;
		if (cues[mid][0] <= seconds) from = mid + 1;
		else to = mid;
	}
	return from - 1;
}

/** "h:mm:ss" or "m:ss" for a moment in a recording. */
export function clock(seconds: number): string {
	const s = Math.max(0, Math.floor(seconds));
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const sec = String(s % 60).padStart(2, '0');
	return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
