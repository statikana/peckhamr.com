/** Stacks to use again: a few that are always there, those kept in this browser, and ones that came in a link. */
import type { Action } from './action.ts';
import { byId } from './actions/index.ts';
import { mediaById } from './media/actions.ts';
import { plain, readSteps, type Step } from './stack.ts';

/** What both have is a picture's here, which is the one that can do more. */
const every = new Map<string, Action>([...mediaById, ...byId]);

const KEY = 'peckhamr-studio-stacks';
export interface Kept {
	name: string;
	stack: unknown;
}
const stack = (...steps: Array<[string, object?]>) => ({ v: 1, steps: steps.map(([name, values]) => ({ do: name, values: values ?? {}, on: true })) });
export const START: Kept[] = [
	{ name: 'Small for the web', stack: stack(['resize', { how: 'longest', longest: 1920 }], ['convert', { to: 'webp', quality: 80 }]) },
	{ name: 'Scan a page', stack: stack(['straighten'], ['scan'], ['convert', { to: 'pdf', quality: 80, page: 'fit' }]) },
	{ name: 'Square with a white border', stack: stack(['border', { to: 'square', width: 40, color: '#ffffff' }]) },
	{ name: 'No hidden data', stack: stack(['strip']) },
	{ name: 'Small enough to send', stack: stack(['resize', { how: 'shortest', shortest: 720 }], ['encode', { to: 'mp4', by: 'size', most: 25 }]) },
	{ name: 'Speech, clear and without pauses', stack: stack(['clean'], ['pauses'], ['loudness', { to: -16 }]) },
	{ name: 'Only the sound, as MP3', stack: stack(['only'], ['encode', { to: 'mp3', by: 'quality', bitrate: 192 }]) }
];

class Shelf {
	mine = $state.raw<Kept[]>([]);
	constructor() {
		try {
			const all: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
			if (Array.isArray(all)) this.mine = all.filter((k): k is Kept => typeof k?.name === 'string' && !!readSteps(k.stack, every));
		} catch {
			// A private window, or something else wrote there.
		}
	}
	/** Says whether it could be written down. */
	#write(mine: Kept[]): boolean {
		this.mine = mine;
		try {
			localStorage.setItem(KEY, JSON.stringify(mine));
			return true;
		} catch {
			return false;
		}
	}
	keep = (name: string, steps: Step[]) => this.#write([...this.mine.filter((k) => k.name !== name), { name, stack: plain(steps) }]);
	drop = (name: string) => this.#write(this.mine.filter((k) => k.name !== name));
}
let shelf: Shelf | undefined;
export const kept = () => (shelf ??= new Shelf());

/** The stack for an address, after the #: it never gets to a server. */
export function toHash(steps: Step[]): string {
	const bytes = new TextEncoder().encode(JSON.stringify(plain(steps)));
	return `#stack=${btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}
/** From a stranger, maybe: what isn't a stack is null, and what isn't allowed in one is left out. */
export function fromHash(hash: string): Step[] | null {
	const it = /^#stack=([\w-]+)$/.exec(hash)?.[1];
	if (!it || it.length > 200_000) return null;
	try {
		const bytes = Uint8Array.from(atob(it.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
		return readSteps(JSON.parse(new TextDecoder().decode(bytes)), every);
	} catch {
		return null;
	}
}
