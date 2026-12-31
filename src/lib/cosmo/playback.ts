/**
 * Where a recording was left: what counts, for the player (Recording.svelte), the lists and the server
 * (server/cosmo/playback.ts). Nothing here has a clock or a player of its own, so it can be tested.
 */
import { clock } from './transcript.ts';

export interface Place {
	/** Seconds into it. */
	position: number;
	/** How long it is, or 0: a browser's own recordings only say so once they were played to the end. */
	length: number;
	/** When it was playing there. */
	at: number;
}

/** Played for less than this, somebody only had a look. */
export const STARTED = 30;
/** Played for this long somewhere else, that's where they are now: until then the kept place stays. */
export const SETTLED = 120;

export function stateOf({ position, length }: Pick<Place, 'position' | 'length'>): 'new' | 'started' | 'finished' {
	if (position < STARTED) return 'new';
	return length && length - position <= Math.min(60, length * 0.03) ? 'finished' : 'started';
}

/** "23 of 78 min", and with seconds for what's short. */
export function howFar({ position, length }: Pick<Place, 'position' | 'length'>): string {
	const short = Math.max(position, length) < 600;
	const at = short ? clock(position) : Math.max(1, Math.floor(position / 60));
	if (!length) return short ? `${at} in` : `${at} min in`;
	return short ? `${at} of ${clock(length)}` : `${at} of ${Math.round(length / 60)} min`;
}

/**
 * The file behind one of Cosmo's download addresses, as its place is kept. `mine`: a file of Ryan's in
 * Cosmo, whose place is on the server. What a link shows and the rig's disks have it in this browser only.
 */
export function recordingAt(src: string): { key: string; mine: boolean } | null {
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

/** The places kept in a browser with one more, and without the oldest once there are too many. */
export function withPlace(all: Record<string, Place>, key: string, place: Place, max = 100): Record<string, Place> {
	const rest = Object.entries(all).filter(([k]) => k !== key).sort(([, a], [, b]) => b.at - a.at);
	return Object.fromEntries([[key, place], ...rest.slice(0, max - 1)]);
}

/** While it plays, its place is kept this often. */
const EVERY = 12_000;
/** The buttons for 15 seconds don't make it another spot. */
const NEARBY = 20;

/**
 * Follows a player and says when a place is worth keeping. Only what was really played counts: a tab
 * that's open on pause never overwrites where another device got to.
 */
export class Follower {
	/** The seconds to play from one spot before it counts: STARTED, SETTLED, or 0 when it goes on from its place. Until that's known, nothing does. */
	owed = Infinity;
	/** In seconds. What's kept says it when the browser can't. */
	length = 0;
	readonly #keep: (place: Place) => void;
	#run = 0;
	#position = 0;
	/** When it was playing there. That goes along, so what's kept late doesn't look new. */
	#at = 0;
	#keptAt = 0;
	/** Something was played that isn't kept yet. */
	#fresh = false;

	constructor(keep: (place: Place) => void) {
		this.#keep = keep;
	}

	/** It played on to here, perhaps minutes at once: a locked phone plays on while the page sleeps. */
	played(position: number, length: number, now: number) {
		const on = position - this.#position;
		this.#position = position;
		if (Number.isFinite(length)) this.length = length;
		if (on <= 0) return;
		this.#at = now;
		this.#keptAt ||= now;
		this.#run += on;
		if (this.#run < this.owed) return;
		this.owed = 0;
		this.#fresh = true;
		if (now - this.#keptAt >= EVERY) this.keep();
	}

	/** Somebody moved it to here. */
	moved(position: number) {
		this.keep();
		if (Math.abs(position - this.#position) > NEARBY) this.#run = 0;
		this.#position = position;
	}

	/** It played to the end, so that's how long it is. */
	ended() {
		if (this.owed) return;
		this.length = this.#position;
		this.#fresh = true;
		this.keep();
	}

	/** This is the place, whatever was there. */
	here(now: number) {
		this.owed = 0;
		this.#at = now;
		this.#fresh = true;
		this.keep();
	}

	/** Paused, closed or out of sight: what isn't kept yet. */
	keep() {
		if (!this.#fresh) return;
		this.#fresh = false;
		this.#keptAt = this.#at;
		const place = { position: this.#position, length: this.length, at: this.#at };
		// Hearing a bit of it again doesn't undo that it's finished.
		if (stateOf(place) === 'finished') [this.owed, this.#run] = [SETTLED, 0];
		this.#keep(place);
	}
}
