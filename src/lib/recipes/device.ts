/** What a device remembers: how far someone is with a recipe, for that evening, and texts they pasted. */
import type { Choice } from './measure.ts';
import type { Reading } from './reading.ts';

const HOURS = 60 * 60_000;

export interface Evening {
	times: number;
	/** Lines shown in another unit than the rest. */
	picks: Record<string, Choice>;
	/** Lines and steps ticked off. */
	done: Record<string, true>;
}
export interface Pasted {
	text: string;
	/** The page it's from, when that couldn't be read. */
	source: string;
	/** What was found in it: a reload doesn't need the rig's AI again. */
	reading?: Reading;
}

const EVENING = 'recipe-evening:';
const PASTED = 'recipe-text:';

function get<T>(key: string): T | null {
	try {
		const { at, ...rest } = JSON.parse(localStorage.getItem(key) ?? '{}') as { at?: number };
		return at && Date.now() - at < life(key) ? (rest as T) : null;
	} catch {
		return null;
	}
}
const life = (key: string) => (key.startsWith(EVENING) ? 14 * HOURS : 14 * 24 * HOURS);

function put(key: string, value: object) {
	try {
		for (const k of Object.keys(localStorage)) if ((k.startsWith(EVENING) || k.startsWith(PASTED)) && !get(k)) localStorage.removeItem(k);
		localStorage.setItem(key, JSON.stringify({ ...value, at: Date.now() }));
	} catch {
		// Full, or not allowed: then it isn't remembered.
	}
}

export const evening = (key: string) => get<Evening>(EVENING + key);
export const rememberEvening = (key: string, value: Evening) => put(EVENING + key, value);
export const pasted = (key: string) => get<Pasted>(PASTED + key);
export function rememberPasted(value: Pasted, key = Date.now().toString(36)): string {
	put(PASTED + key, value);
	return key;
}
