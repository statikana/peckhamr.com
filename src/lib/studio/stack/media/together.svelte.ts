/** Everything that's open, with the same steps: saved together, or put one after the other as one file. */
import { toCosmo } from '../cosmo.ts';
import { download } from '../save.ts';
import { stem } from '../ui/words.ts';
import { apart, zip } from '../zip.ts';
import type { MediaTo } from './formats.ts';
import type { Item } from './item.svelte.ts';
import { joined, makeHere, type Going } from './make.ts';
import { plan } from './plan.ts';
import type { MediaWork } from './work.svelte.ts';

export type How = 'zip' | 'cosmo' | 'join';

export class Together {
	going = $state.raw<Going | null>(null);
	said = $state('');
	folder = $state('');
	#work: MediaWork;
	#stopper: AbortController | null = null;
	constructor(work: MediaWork) {
		this.#work = work;
	}

	/** One size, one speed of pictures and one kind for all, taken from the first. */
	#match(items: Item[]) {
		const plans = items.map((i) => plan(i.id, this.#work.editor.steps, i.known!, i.shape, i.heard));
		const [first] = plans;
		if (plans.some((p) => !!p.video !== !!first.video)) throw new Error('Video and sound can’t be put one after the other');
		if (first.to === 'gif' || first.to === 'png' || first.to === 'jpg') throw new Error('Only videos and sounds can be put one after the other');
		return { to: first.to as MediaTo, w: first.w - (first.w % 2), h: first.h - (first.h % 2), fps: Math.min(60, Math.round(first.fps * 100) / 100) };
	}

	async run(how: How) {
		if (this.going) return;
		const { items, editor, cosmo } = this.#work;
		const { steps } = editor;
		this.said = this.folder = '';
		const { signal } = (this.#stopper = new AbortController());
		this.going = { what: 'Opening them', done: 0, left: 0 };
		const parts: Array<{ name: string; blob: Blob }> = [];
		try {
			await Promise.all(items.map((i) => i.ready));
			const bad = items.find((i) => !i.known);
			if (bad) throw new Error(`${bad.name}: ${bad.problem}`);
			const match = how === 'join' ? this.#match(items) : undefined;
			for (const [n, item] of items.entries()) {
				const say = (g: Going) => signal.aborted || (this.going = { ...g, what: `${n + 1} of ${items.length}: ${g.what.toLowerCase()}`, done: (n + g.done) / items.length, left: 0 });
				// Pauses can only be cut out of what was listened to.
				while (item.known!.audio && !item.shape && steps.some((s) => s.on && s.do === 'pauses')) {
					signal.throwIfAborted();
					await new Promise((r) => setTimeout(r, 200));
				}
				const made = await makeHere(item, steps, '', { signal, say, match });
				const blob = await made.blob();
				if (!made.same) URL.revokeObjectURL(made.url);
				parts.push({ name: `${stem(item.name)}.${made.same ? (/\.([^.]+)$/.exec(item.name)?.[1] ?? made.to) : made.to}`, blob });
				if (parts.reduce((a, p) => a + p.blob.size, 0) > 1.5e9) throw new Error('Together that’s more than this browser can hold. Fewer at a time');
			}
			if (how === 'cosmo') {
				const names = apart(parts.map((p) => p.name));
				for (const [i, { blob }] of parts.entries()) {
					this.going = { what: `Sending ${i + 1} of ${parts.length}`, done: i / parts.length, left: 0 };
					this.folder = (await toCosmo(blob, names[i], cosmo?.folder ?? '', 'Made in Studio')).folder;
				}
				this.said = `${parts.length} files are in Cosmo`;
			} else if (how === 'zip') download(await zip(parts), 'studio.zip');
			else {
				this.going = { what: 'Putting them together', done: 0, left: 0 };
				download(await joined(parts.map((p) => p.blob), match!.to, signal), `${stem(items[0].name)}, joined.${match!.to}`);
			}
		} catch (err) {
			if (!signal.aborted) this.said = (err as Error).message;
		} finally {
			this.going = null;
		}
	}
	stop = () => this.#stopper?.abort(new Error('stopped'));
}
