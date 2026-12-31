/**
 * Where recordings were left, as this browser has it (what counts: playback.ts). What a link shows and the
 * rig's disks play is kept only here. For Ryan's files in Cosmo it's a copy, for when there's no
 * connection: the server has the place, so that every device goes on from the same one.
 */
import { fileAt, withNewest } from './kept';
import type { Place } from './playback';

type Kept = Place & { /** The server doesn't have it yet. */ unsent?: boolean };
const KEY = 'cosmo-places';

let all = $state.raw<Record<string, Kept>>({});

function read() {
	try {
		all = JSON.parse(localStorage.getItem(KEY) ?? '{}');
	} catch {
		// A private window: they last as long as the page.
	}
}
function write(key: string, place: Kept) {
	read(); // another tab may have played something else
	all = withNewest(all, key, place);
	try {
		localStorage.setItem(KEY, JSON.stringify(all));
	} catch {
		// a private window
	}
}
if (typeof window !== 'undefined') {
	read();
	addEventListener('storage', (e) => e.key === KEY && read());
}

/** The server's answer is the place that counts: this one, unless another device played it later. */
async function ask(id: string, place?: Place): Promise<Place | null> {
	const signal = AbortSignal.timeout(8000);
	const res = await (place
		? // It arrives even when the page is closing.
			fetch('/cosmo/api', { method: 'POST', keepalive: true, signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'place', id, position: place.position, length: place.length, ago: Math.max(0, Date.now() - place.at) }) })
		: fetch(`/cosmo/api?${new URLSearchParams({ action: 'place', id })}`, { cache: 'no-store', signal }));
	const d = await res.json();
	if (!d.ok) throw new Error(d.error);
	if (place && all[id]?.at === place.at) write(id, { position: place.position, length: place.length, at: place.at });
	return d.place;
}

/** What's kept for the recording at this address. Throws when only the server knows, and it doesn't answer. */
export async function placeFor(src: string): Promise<Place | null> {
	const rec = fileAt(src);
	const here = rec && all[rec.key];
	if (!rec?.mine) return here ?? null;
	try {
		return await ask(rec.key, here?.unsent ? here : undefined);
	} catch (err) {
		if (here) return here;
		throw err;
	}
}

export function keepPlace(src: string, place: Place) {
	const rec = fileAt(src);
	if (!rec) return;
	write(rec.key, rec.mine ? { ...place, unsent: true } : place);
	if (rec.mine) ask(rec.key, place).catch(() => {}); // it goes along with the next one, or when it's opened again
}

/** For a list: this browser's, unless the server's is newer. */
export function placeHere(key: string, there?: Place): Place | undefined {
	const here = all[key];
	return here && !(there && there.at > here.at) ? here : there;
}
