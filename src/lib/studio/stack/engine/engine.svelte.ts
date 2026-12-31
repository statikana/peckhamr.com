/**
 * The page's side of the engine: asks the workers for what's missing, and holds what came. Two of them do
 * the same work: one on small copies for the eye, one on the full size in the background (see serve.ts).
 */
import { SvelteMap } from 'svelte/reactivity';
import type { Values } from '../action.ts';
import { byId } from '../actions/index.ts';
import { keysOf, type Step } from '../stack.ts';
import { finished, onFile, untouched } from './finish.ts';
import type { FromWorker, Made, Source, SourceInfo, ToWorker } from './talk.ts';

/** A phone's browser ends a page that takes too much, so there it works with fewer pixels and keeps less. */
const phone = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const MOST = phone ? (bigCanvas() ? 24e6 : 16.7e6) : 120e6;
/** Older iPhones have none above 16.7 million pixels: it stays empty, without an error. */
function bigCanvas(): boolean {
	const canvas = Object.assign(document.createElement('canvas'), { width: 4096, height: 4097 });
	const ctx = canvas.getContext('2d');
	ctx?.fillRect(4095, 4096, 1, 1);
	const drew = ctx?.getImageData(4095, 4096, 1, 1).data[3] === 255;
	canvas.width = canvas.height = 0;
	return drew;
}
const ROOM = phone ? 200e6 : 800e6;
/** The full size is made once nothing changed for this long. */
const QUIET = 450;
/** Cards' pictures that are kept, for undo. */
const MOST_SMALL = 150;

export interface Small {
	picture: ImageBitmap;
	w: number;
	h: number;
	problem: string;
	note: string;
}
export interface Shown {
	key: string;
	picture: ImageBitmap;
	/** The size it stands for. */
	w: number;
	h: number;
	/** What saving did to it isn't in there yet. */
	rough: boolean;
}
export interface View {
	source: Source;
	steps: Step[];
	/** Which step is open; -1 for none. */
	open: number;
	/** What the stage shows: after how many steps. */
	at: number | 'end';
	/** Other points the stage has to have at hand. */
	also: Array<number | 'end'>;
	/** The stage's longer side, in pixels of the screen. */
	longest: number;
	/** How many pixels of the screen one of the picture takes. */
	zoom: number;
}

/** Without a worker that can draw (Safari before 16.4), the page does the work itself. */
function connect(on: (m: FromWorker) => void): { send(m: ToWorker, give?: Transferable[]): void; end(): void } {
	if (typeof Worker === 'function' && typeof OffscreenCanvas === 'function' && new OffscreenCanvas(1, 1).getContext('2d')) {
		const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
		worker.onmessage = (e: MessageEvent<FromWorker>) => on(e.data);
		return { send: (m, give = []) => worker.postMessage(m, give), end: () => worker.terminate() };
	}
	let ended = false;
	const ready = import('./serve.ts').then(({ serve }) => serve((m) => ended || on(m)));
	return { send: (m) => void ready.then((to) => ended || to(m)), end: () => void (ended = true) };
}
type Worked = ReturnType<typeof connect>;

export class Engine {
	/** What's known of the file, once it's open. */
	info = $state.raw<SourceInfo | null>(null);
	/** Why it can't be opened. */
	problem = $state('');
	/** The cards' pictures, by the keys of `keysOf`. */
	small = new SvelteMap<string, Small>();
	/** On the stage now. It stays until there's a newer one. */
	shown = $state.raw<Shown | null>(null);
	/** What the stage was asked to have, by key. */
	has = new SvelteMap<string, Shown>();
	made = $state.raw<Made | null>(null);
	making = $state.raw<{ done: number; what: string } | null>(null);
	failed = $state('');

	/** Pictures that only the page can make, by the source's name. */
	makers = new Map<string, () => Promise<ImageBitmap | null>>();

	#look: Worked | null = null;
	#make: Worked | null = null;
	#view: View | null = null;
	#want: string[] = [];
	#key = '';
	#timer: ReturnType<typeof setTimeout> | undefined;
	/** In the middle of something that can't be stopped. */
	#slow = false;
	#waiting: Array<{ done(m: Made): void; fail(err: Error): void }> = [];
	#begun = new Map<number, (values: Values) => void>();
	#count = 0;

	/** The stack as it's carried out, with the saving at its end. */
	steps = (steps: Step[]) => (this.info ? finished(steps, this.info.own) : steps);

	/** What the page shows now. Asks for what isn't there yet. */
	show(view: View) {
		if (view.source.id !== this.#view?.source.id) this.#forget();
		this.#view = view;
		const steps = this.steps(view.steps);
		const keys = [view.source.id, ...keysOf(view.source.id, steps)];
		const key = (at: number | 'end') => keys[at === 'end' ? keys.length - 1 : at];
		this.#want = [...new Set([view.at, ...view.also].map(key))];
		for (const [k, it] of this.has) {
			if (this.#want.includes(k)) continue;
			this.has.delete(k);
			if (it !== this.shown) it.picture.close();
		}
		const there = this.has.get(this.#want[0]);
		if (there) this.#put(there);
		const has = Object.fromEntries([...this.has].map(([k, { picture }]) => [k, Math.max(picture.width, picture.height)]));
		const cards = keys.filter((k) => this.small.has(k));
		if (!this.info || this.#want.some((k) => !(k in has)) || cards.length < keys.length || this.#grown(view)) {
			this.#send('look', { kind: 'look', source: view.source, steps: $state.snapshot(view.steps), most: MOST, want: this.#want, has, cards, longest: view.longest });
		}
		if (keys.at(-1) !== this.#key) {
			this.#key = keys.at(-1)!;
			this.failed = '';
			this.#stop('changed');
		}
		if (this.info) this.#later();
	}
	#longest = 0;
	#grown(view: View) {
		const more = view.longest > this.#longest * 1.2;
		if (more) this.#longest = view.longest;
		return more;
	}

	/** Whether the stage's picture has to be made in full to be right. */
	#blurry(): boolean {
		const [shown, view] = [this.shown, this.#view];
		if (!shown || !view || shown.key !== this.#want[0]) return false;
		return shown.rough || (view.zoom * shown.w > shown.picture.width * 1.35 && shown.picture.width < shown.w);
	}
	#later(wait = QUIET) {
		clearTimeout(this.#timer);
		const { source, steps } = this.#view!;
		if (this.made?.key !== this.#key && source.file && untouched(steps) && !onFile(steps).length) {
			const { w, h, was, own } = this.info!;
			const [fileW, fileH] = was ?? [w, h];
			this.#done({ key: this.#key, blob: source.file, w: fileW, h: fileH, save: own, quality: own.quality, same: true, note: '' });
		}
		if ((this.made?.key === this.#key || this.failed) && !this.#blurry()) return;
		this.#timer = setTimeout(() => this.#order(), wait);
	}
	#order() {
		// It would push the other one out. What's needed here is asked for again after it.
		if (this.#other) return;
		const { source, steps, longest, zoom, open } = this.#view!;
		const view = this.#blurry() ? { key: this.#want[0], longest: zoom * this.shown!.w > longest * 1.1 ? 1e9 : longest } : null;
		const file = this.made?.key !== this.#key;
		if (!view && !file) return;
		if (file) this.making ??= { done: 0, what: '' };
		this.#send('make', { kind: 'make', source, steps: $state.snapshot(steps), most: MOST, room: ROOM, view, open, file });
	}

	/** The finished file. It's there already when nothing changed for a moment. */
	file(): Promise<Made> {
		if (this.made?.key === this.#key) return Promise.resolve(this.made);
		return new Promise((done, fail) => {
			this.#waiting.push({ done, fail });
			this.failed = '';
			clearTimeout(this.#timer);
			this.#order();
		});
	}
	#other: { n: number; source: Source; done(m: Made): void; fail(err: Error): void } | null = null;
	/** The finished file of another picture, or by other steps. One at a time. */
	async of(source: Source, steps: Step[]): Promise<Made> {
		clearTimeout(this.#timer);
		try {
			return await new Promise<Made>((done, fail) => {
				this.#other = { n: ++this.#count, source, done, fail };
				this.#send('make', { kind: 'make', source, steps: $state.snapshot(steps), most: MOST, room: ROOM, view: null, open: 0, file: true, n: this.#count });
			});
		} finally {
			this.#other = null;
			if (this.#view) this.#later();
		}
	}
	/** Ends the making of it. It's made again with the next change, or when it's asked for. */
	stop() {
		this.#stop('stopped');
		this.failed = 'Stopped';
	}
	#stop(why: string) {
		clearTimeout(this.#timer);
		if (this.making || this.#other) {
			if (this.#slow) this.#end('make');
			else this.#make?.send({ kind: 'stop' });
			this.making = null;
		}
		for (const { fail } of this.#waiting.splice(0)) fail(new Error(why));
		this.#other?.fail(new Error(why));
	}

	/** Better values for a new step after these, from the picture as it is there. */
	begin(source: Source, steps: Step[], action: string, values: Values): Promise<Values> {
		if (!byId.get(action)?.begin) return Promise.resolve({});
		const n = ++this.#count;
		return new Promise((done) => {
			this.#begun.set(n, done);
			this.#send('look', { kind: 'begin', n, source, steps: $state.snapshot(steps), do: action, values, most: MOST, longest: this.#view?.longest ?? 1000 });
		});
	}

	#send(to: 'look' | 'make', m: ToWorker) {
		if (to === 'look') (this.#look ??= connect((r) => this.#on(r, 'look'))).send(m);
		else (this.#make ??= connect((r) => this.#on(r, 'make'))).send(m);
	}
	#end(which: 'look' | 'make') {
		if (which === 'look') {
			this.#look?.end();
			this.#look = null;
		} else {
			this.#make?.end();
			this.#make = null;
			this.#slow = false;
		}
	}

	#on(m: FromWorker, from: 'look' | 'make') {
		const id = this.#view?.source.id;
		if (m.kind === 'open') return void this.#open(m.id, from);
		if (m.kind === 'begun') {
			this.#begun.get(m.n)?.(m.values);
			return void this.#begun.delete(m.n);
		}
		if ((m.kind === 'made' || m.kind === 'failed') && m.n) {
			if (m.n !== this.#other?.n) return;
			this.#slow = false;
			return m.kind === 'made' ? this.#other.done(m) : this.#other.fail(new Error(m.message));
		}
		if (m.kind === 'source') {
			if (m.id !== id) return;
			const { kind: _, id: __, ...info } = m;
			this.info = info;
			this.show(this.#view!);
		} else if (m.kind === 'small') {
			this.small.get(m.key)?.picture.close();
			this.small.set(m.key, m);
			for (const [key, it] of this.small) {
				if (this.small.size <= MOST_SMALL) break;
				it.picture.close();
				this.small.delete(key);
			}
		} else if (m.kind === 'stage') this.#staged(m);
		else if (m.kind === 'progress') {
			this.#slow = m.slow;
			if (this.making) this.making = m;
		} else if (m.kind === 'made') {
			if (m.key !== this.#key) return;
			this.#done(m);
		} else if (m.of === 'source') {
			if (m.id === id) this.problem = m.message;
		} else if (m.id === this.#key || m.id === id) {
			this.making = null;
			this.failed = m.message;
			for (const { fail } of this.#waiting.splice(0)) fail(new Error(m.message));
		}
	}
	#done(made: Made) {
		this.#slow = false;
		this.making = null;
		this.made = made;
		for (const { done } of this.#waiting.splice(0)) done(made);
	}

	#staged(m: FromWorker & { kind: 'stage' }) {
		const front = this.#want[0];
		const wanted = this.#want.includes(m.key);
		// While a number is dragged, what comes is always a bit old. It's still newer than what shows.
		if (!wanted && (!m.front || this.has.has(front))) return m.picture.close();
		const before = this.has.get(m.key);
		if (before && before !== this.shown) before.picture.close();
		if (wanted) this.has.set(m.key, m);
		if (m.key === front || !wanted) this.#put(m);
		if (this.info) this.#later(m.rough ? QUIET : 0);
	}
	#put(it: Shown) {
		const old = this.shown;
		this.shown = it;
		if (old && old !== it && this.has.get(old.key) !== old) old.picture.close();
	}

	/** Makes it here: with its own maker, or by an <img>, which opens what nothing else does. */
	async #open(id: string, to: 'look' | 'make') {
		const file = this.#view?.source.id === id ? this.#view.source.file : this.#other?.source.id === id ? this.#other.source.file : undefined;
		const picture = await (this.makers.get(id)?.() ?? (file ? byImage(file) : Promise.resolve(null))).catch(() => null);
		(to === 'look' ? this.#look : this.#make)?.send({ kind: 'opened', id, picture }, picture ? [picture] : []);
	}

	#forget() {
		this.#stop('changed');
		this.info = this.made = null;
		this.problem = this.failed = this.#key = '';
		this.#want = [];
		for (const it of new Set([...this.has.values(), ...(this.shown ? [this.shown] : [])])) it.picture.close();
		this.has.clear();
		this.shown = null;
	}
	/** For when the page goes. */
	close() {
		this.#forget();
		this.#end('look');
		this.#end('make');
	}
}

async function byImage(file: Blob): Promise<ImageBitmap | null> {
	const url = URL.createObjectURL(file);
	try {
		const image = Object.assign(new Image(), { src: url });
		await image.decode();
		// An SVG without a size of its own.
		const [w, h] = [image.naturalWidth || 1000, image.naturalHeight || 1000];
		const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
		canvas.getContext('2d')!.drawImage(image, 0, 0, w, h);
		return await createImageBitmap(canvas);
	} finally {
		URL.revokeObjectURL(url);
	}
}
