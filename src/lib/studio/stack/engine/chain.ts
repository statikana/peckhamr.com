/**
 * Runs a stack, and keeps what the steps gave: after a change, only what comes after it is done again.
 * No DOM in here. How a file is written and read back is given to it.
 */
import { CannotDo, isQuiet, type Picture, type PictureAction } from '../action.ts';
import { FORMATS, type SaveAs } from '../formats.ts';
import { within } from '../pixels/within.ts';
import type { Step } from '../stack.ts';
import type { Written } from './write.ts';

/** How things are after a step. */
export interface Stand {
	picture: Picture;
	/** How the file is to be saved: set by the last Convert. */
	save: SaveAs | null;
	/**
	 * Saving that way changes the picture, and that's still to be done. It waits, because the last one is
	 * the finished file, and that would otherwise be written twice.
	 */
	due: boolean;
	/** The file with exactly this picture in it, once it's written. */
	file: Written | null;
	/** Something was done to the pixels: the file as it came won't do any more. */
	changed: boolean;
	/** Why the step couldn't do its work. */
	problem: string;
	/** What it has to say about it. */
	note: string;
	/** What saving it did to the picture isn't in here, because this copy is too small for that. */
	rough: boolean;
}

export interface Order {
	/** The name of the picture it starts from. */
	source: string;
	steps: Step[];
	/** From `keysOf`. */
	keys: string[];
	/** Which are worth keeping, by key. */
	keep(key: string): boolean;
	/** Before each step that has to be done. It may throw, to stop there. */
	before?(at: number): Promise<void>;
}

export class Chain {
	#kept = new Map<string, Stand>();
	#actions: Map<string, PictureAction>;
	#start: () => Promise<Picture>;
	#settle: (s: Stand) => Promise<Stand>;

	/** `start` gives the picture itself, `settle` carries out a Convert that's due. */
	constructor(actions: Map<string, PictureAction>, start: () => Promise<Picture>, settle: (s: Stand) => Promise<Stand>) {
		this.#actions = actions;
		this.#start = start;
		this.#settle = settle;
	}

	/** Lets go of what isn't asked for, then of what wasn't used for longest, until it fits in `room` bytes. */
	trim(room: number, keep: (key: string) => boolean = () => true) {
		let bytes = 0;
		for (const [key, { picture }] of [...this.#kept].reverse()) {
			bytes += picture.data.length;
			if (!keep(key) || bytes > room) {
				this.#kept.delete(key);
				bytes -= picture.data.length;
			}
		}
	}

	/** After step `at`; -1 is the picture as it came. */
	async after(order: Order, at: number): Promise<Stand> {
		while (at >= 0 && !order.steps[at].on) at--;
		const key = at < 0 ? order.source : order.keys[at];
		const kept = this.#kept.get(key);
		if (kept) {
			// The newest is last.
			this.#kept.delete(key);
			this.#kept.set(key, kept);
			return kept;
		}
		const stand = at < 0 ? { picture: await this.#start(), save: null, due: false, file: null, changed: false, problem: '', note: '', rough: false } : await this.#step(order, at);
		if (order.keep(key)) this.#kept.set(key, stand);
		return stand;
	}

	async #step(order: Order, at: number): Promise<Stand> {
		const step = order.steps[at];
		const action = this.#actions.get(step.do)!;
		let was = await this.after(order, at - 1);
		const quiet = isQuiet(action, step.values);
		await order.before?.(at);
		if (was.due && !(quiet && !action.saves)) was = await this.settled(was);
		const kept = [...this.#kept.values()].some((s) => s.picture === was.picture);
		const needed = kept || !!step.area;
		try {
			const given = quiet && !action.saves ? was.picture : await action.run(needed ? { ...was.picture, data: was.picture.data.slice() } : was.picture, step.values);
			if (step.area && action.area) within(was.picture, given, step.area);
			const save = action.saves?.(step.values) ?? was.save;
			const { note = '', ...picture } = given;
			return {
				picture,
				save,
				due: action.saves ? FORMATS[save!.to].lossy : was.due,
				file: quiet && !action.saves ? was.file : null,
				changed: was.changed || !quiet,
				problem: '',
				note,
				rough: was.rough
			};
		} catch (err) {
			// It may have begun to write in what it was given.
			const picture = needed ? was.picture : (await this.after({ ...order, before: undefined }, at - 1)).picture;
			return { ...was, picture, problem: reasonFor(err), note: '' };
		}
	}

	/** With a Convert that was still due carried out. Kept that way too, so it isn't done again. */
	async settled(stand: Stand): Promise<Stand> {
		if (!stand.due) return stand;
		const done = await this.#settle(stand);
		for (const [key, s] of this.#kept) if (s === stand) this.#kept.set(key, done);
		return done;
	}
}

export function reasonFor(err: unknown): string {
	if (err instanceof CannotDo) return err.message;
	if (err instanceof RangeError) return 'There isn’t enough memory for this here';
	return `That didn’t work: ${err instanceof Error ? err.message : String(err)}`;
}
