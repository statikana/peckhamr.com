/** Listening for words, for the two cards that need them: what's going on, and what came of it. */
import { keysOf } from '../../stack.ts';
import { moved } from '../cues.ts';
import type { Item } from '../item.svelte.ts';
import { hearHere, hearOnRig, RIG_MOST, type Going, type Words } from '../make.ts';
import type { MediaWork } from '../work.svelte.ts';

export class Listening {
	going = $state.raw<Going | null>(null);
	said = $state('');
	#stopper: AbortController | null = null;
	#work: MediaWork;
	/** The step it's for: what's heard is the sound before it. */
	#at: () => number;
	constructor(work: MediaWork, at: () => number) {
		this.#work = work;
		this.#at = at;
	}
	key = (item: Item) => [item.id, ...keysOf(item.id, this.#work.editor.steps.slice(0, this.#at()))].at(-1)!;
	words = $derived.by<Words | undefined>(() => (this.#work.item ? this.#work.words.get(this.key(this.#work.item)) : undefined));
	/** Whether the rig can: it needs the file, and only takes so much from here. */
	rig = $derived.by(() => this.#work.rig && !!this.#work.item && (!!this.#work.cosmoId || this.#work.item.file.size <= RIG_MOST));

	async go(onRig: boolean, item = this.#work.item!): Promise<Words | undefined> {
		this.stop();
		this.said = '';
		const stopper = (this.#stopper = new AbortController());
		const [key, steps] = [this.key(item), this.#work.editor.steps.slice(0, this.#at())];
		const say = (g: Going) => stopper.signal.aborted || (this.going = g);
		this.going = { what: 'Starting', done: 0, left: 0 };
		try {
			let words: Words;
			if (onRig) {
				const { pieces } = this.#work.flowAt(this.#at());
				words = await hearOnRig(item, this.#work.cosmoId, stopper.signal, say);
				// It heard all of it, as it came.
				if (words.cues.length && (pieces.length !== 1 || pieces[0].from || pieces[0].rate !== 1 || pieces[0].to < item.known!.duration)) {
					const cues = moved(words.cues, pieces);
					words = { cues, text: cues.map((c) => c.text).join(' ') };
				}
			} else words = await hearHere(item, steps, stopper.signal, say);
			this.#work.words.set(key, words);
			if (!words.text) this.said = 'Nobody says anything in it, as far as can be heard';
			return words;
		} catch (err) {
			if (!stopper.signal.aborted) this.said = (err as Error).message;
		} finally {
			if (this.#stopper === stopper) this.going = null;
		}
	}
	stop = () => {
		this.#stopper?.abort(new Error('stopped'));
		this.going = null;
	};
}
