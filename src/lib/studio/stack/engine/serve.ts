/**
 * The work, in a worker, or on the page in a browser without one that can draw. `look` is for the eye:
 * small copies, at once. `make` is the real thing in full size, in a second worker, so that looking never
 * waits for it.
 */
import { byId } from '../actions/index.ts';
import { scaleOf, type Picture } from '../action.ts';
import { FORMATS } from '../formats.ts';
import { averaged } from '../pixels/pixels.ts';
import { atMost } from '../pixels/resize.ts';
import { keysOf, type Step } from '../stack.ts';
import { Chain, reasonFor, type Stand } from './chain.ts';
import { finished, onFile, untouched } from './finish.ts';
import { openSource, type Opened } from './open.ts';
import type { LookOrder, MakeOrder, Source, Tell, ToWorker } from './talk.ts';
import { readBack, write } from './write.ts';

/** A card's picture, in pixels. */
const SMALL = 180;
/** What the stage's copies may take. */
const ROOM_FOR_LOOKING = 160e6;
/** The most pixels a copy for the stage has. */
const MOST_ON_STAGE = 5e6;

/** Lets waiting messages in. A timer would take 4 ms and more. */
const { port1, port2 } = new MessageChannel();
const waiting: Array<() => void> = [];
port1.onmessage = () => waiting.shift()?.();
const pause = () => new Promise<void>((go) => {
	waiting.push(go);
	port2.postMessage(0);
});

/** Does one thing at a time. What comes in meanwhile waits, and only the newest of it is done. */
class Latest<T> {
	#newest: T | null = null;
	#busy = false;
	#work: (it: T, old: () => boolean) => Promise<void>;
	constructor(work: (it: T, old: () => boolean) => Promise<void>) {
		this.#work = work;
	}
	/** Null: whatever it's doing isn't wanted any more. */
	async order(it: T | null) {
		this.#newest = it;
		if (this.#busy) return;
		this.#busy = true;
		for (let done: T | null = null; this.#newest !== done; ) {
			const now: T | null = (done = this.#newest);
			if (now) await this.#work(now, () => this.#newest !== now);
		}
		this.#busy = false;
	}
}

const bitmap = (p: { data: Uint8ClampedArray<ArrayBuffer>; w: number; h: number }) => createImageBitmap(new ImageData(p.data, p.w, p.h));
type Ask = (id: string) => Promise<ImageBitmap | null>;

class Look {
	#tell: Tell;
	#ask: Ask;
	#source: Source | null = null;
	#file: Opened | null = null;
	#chain!: Chain;
	/** How long the copy is that everything starts from. */
	#longest = 0;
	#line = Promise.resolve();

	constructor(tell: Tell, ask: Ask) {
		this.#tell = tell;
		this.#ask = ask;
	}

	/** What's asked for goes one after the other: an order, and values to begin with. */
	#turn<T>(work: () => Promise<T>): Promise<T> {
		const done = this.#line.then(work);
		this.#line = done.then(() => {}, () => {});
		return done;
	}

	async #use(source: Source, most: number, longest: number): Promise<Opened> {
		if (this.#source?.id === source.id && this.#file) return this.#file;
		this.#source = null;
		const file = await openSource(source, most, this.#ask);
		this.#tell({ kind: 'source', id: source.id, w: file.w, h: file.h, was: file.was, own: file.own, from: file.from, hidden: file.hidden });
		this.#source = source;
		this.#file = file;
		this.#start(longest, most, file);
		return file;
	}
	/** From a copy of this size on. The file is only open for as long as it takes to make the copy. */
	#start(longest: number, most: number, open: Opened | null = null) {
		this.#longest = longest;
		const source = this.#source!;
		this.#chain = new Chain(
			byId,
			async () => {
				const file = open ?? (await openSource(source, most, this.#ask));
				open = null;
				const picture = file.picture(longest);
				file.close();
				return picture;
			},
			// On a much smaller copy, what a format does to a picture would look nothing like it: the full size shows that. AVIF takes too long.
			async (s) => (scaleOf(s.picture) < 0.75 || s.save!.to === 'avif' ? { ...s, due: false, rough: true } : settle(s))
		);
	}

	order = (o: LookOrder, old: () => boolean) => this.#turn(() => this.#order(o, old));
	async #order(o: LookOrder, old: () => boolean): Promise<void> {
		let file: Opened;
		try {
			file = await this.#use(o.source, o.most, o.longest);
		} catch (err) {
			return this.#tell({ kind: 'failed', of: 'source', id: o.source.id, message: reasonFor(err) });
		}
		const steps = finished(o.steps, file.own);
		const keys = keysOf(o.source.id, steps);
		const order = { source: o.source.id, steps, keys, keep: () => true };
		const at = async (key: string) => this.#chain.settled(await this.#chain.after(order, keys.lastIndexOf(key)));
		for (const [n, key] of o.want.entries()) {
			if (n && old()) return;
			let stand = await at(key);
			if (!n && this.#fit(stand.picture, o, file)) stand = await at(key);
			const { picture, rough } = stand;
			if (Math.abs((o.has[key] ?? 0) / Math.max(picture.w, picture.h) - 1) < 0.15) continue;
			const image = await bitmap(picture);
			this.#tell({ kind: 'stage', key, picture: image, w: picture.fullW, h: picture.fullH, rough, front: !n }, [image]);
			await pause();
		}
		for (const [n, key] of [o.source.id, ...keys].entries()) {
			if (o.cards.includes(key) || (n && !steps[n - 1].on)) continue;
			await pause();
			if (old()) return;
			const { picture, problem, note } = await this.#chain.after(order, n - 1);
			const by = Math.floor(Math.max(picture.w, picture.h) / SMALL);
			const image = await bitmap(atMost(by > 1 ? averaged(picture, by) : picture, SMALL));
			this.#tell({ kind: 'small', key, picture: image, w: picture.fullW, h: picture.fullH, problem, note }, [image]);
		}
		this.#chain.trim(ROOM_FOR_LOOKING);
	}
	/** Cut to a small part, a picture needs a bigger copy to begin with. Says whether everything is to be done again. */
	#fit(p: Picture, o: LookOrder, file: Opened): boolean {
		const wanted = Math.min(o.longest, Math.max(p.fullW, p.fullH)) / Math.max(p.w, p.h);
		const whole = Math.max(file.w, file.h);
		const most = Math.min(whole, Math.sqrt((MOST_ON_STAGE * whole * whole) / (file.w * file.h)));
		const longest = Math.round(Math.min(most, Math.max(Math.min(o.longest, whole), this.#longest * wanted)));
		if (longest / this.#longest < 1.3 && longest / this.#longest > 0.6) return false;
		this.#start(longest, o.most);
		return true;
	}

	begin = (o: ToWorker & { kind: 'begin' }) => this.#turn(async () => {
		try {
			await this.#use(o.source, o.most, o.longest);
			const keys = keysOf(o.source.id, o.steps);
			const { picture } = await this.#chain.after({ source: o.source.id, steps: o.steps, keys, keep: () => true }, o.steps.length - 1);
			this.#tell({ kind: 'begun', n: o.n, values: byId.get(o.do)?.begin?.(picture, o.values) ?? {} });
		} catch {
			this.#tell({ kind: 'begun', n: o.n, values: {} });
		}
	});
}

const settle = async (s: Stand): Promise<Stand> => {
	const file = s.file ?? (await write(s.picture, s.save!));
	const p = await readBack(file);
	return { ...s, file, due: false, picture: { ...p, fullW: p.w, fullH: p.h } };
};

/** Null when the file can't be changed without writing it anew. */
async function cleaned(file: Blob, steps: Step[]): Promise<Blob | null> {
	let bytes: Uint8Array<ArrayBuffer> | null = new Uint8Array(await file.arrayBuffer());
	for (const change of onFile(steps)) bytes = bytes && change(bytes);
	return bytes && new Blob([bytes], { type: file.type });
}

class Stopped extends Error {}

class Make {
	#tell: Tell;
	#ask: Ask;
	#source: Source | null = null;
	#info!: Opened;
	#chain!: Chain;

	constructor(tell: Tell, ask: Ask) {
		this.#tell = tell;
		this.#ask = ask;
	}

	async #use(source: Source, most: number) {
		if (this.#source?.id === source.id) return;
		let open: Opened | null = await openSource(source, most, this.#ask);
		this.#info = open;
		this.#source = source;
		this.#chain = new Chain(
			byId,
			async () => {
				const file = open ?? (await openSource(source, most, this.#ask));
				open = null;
				const picture = file.picture();
				file.close();
				return picture;
			},
			settle
		);
	}

	order = async (o: MakeOrder, old: () => boolean): Promise<void> => {
		let key = '';
		try {
			this.#say(0, 'Opening');
			await this.#use(o.source, o.most);
			const steps = finished(o.steps, this.#info.own);
			const keys = keysOf(o.source.id, steps);
			key = keys.at(-1)!;
			await this.#make(o, steps, keys, old);
		} catch (err) {
			if (!(err instanceof Stopped)) this.#tell({ kind: 'failed', of: 'make', id: key || o.source.id, n: o.n, message: reasonFor(err) });
		}
	};
	#say = (done: number, what: string, slow = false) => this.#tell({ kind: 'progress', done, what, slow });

	async #make(o: MakeOrder, steps: Step[], keys: string[], old: () => boolean) {
		const input = o.open > 0 ? keys[o.open - 1] : o.source.id;
		const keep = (key: string) => key === input || key === o.source.id || key === o.view?.key;
		const order = {
			source: o.source.id,
			steps,
			keys,
			keep,
			before: async (at: number) => {
				this.#say((at + 1) / (steps.length + 2), byId.get(steps[at].do)!.name);
				await pause();
				if (old()) throw new Stopped();
			}
		};
		this.#chain.trim(o.room, keep);
		if (o.view) {
			const { picture } = await this.#chain.settled(await this.#chain.after(order, keys.lastIndexOf(o.view.key)));
			const image = await bitmap(atMost(picture, o.view.longest));
			this.#tell({ kind: 'stage', key: o.view.key, picture: image, w: picture.fullW, h: picture.fullH, rough: false, front: true }, [image]);
		}
		if (!o.file) return;
		const end = await this.#chain.after(order, keys.length - 1);
		await pause();
		if (old()) throw new Stopped();
		const save = end.save!;
		const came = !end.changed && untouched(o.steps) ? o.source.file : undefined;
		const clean = came && onFile(o.steps).length ? await cleaned(came, o.steps) : null;
		const same = !!came && !onFile(o.steps).length;
		if (!came && !end.file) this.#say((steps.length + 1) / (steps.length + 2), `Writing ${FORMATS[save.to].name}`, save.to === 'avif');
		const [fileW, fileH] = this.#info.was ?? [this.#info.w, this.#info.h];
		const asIs = same ? came : clean;
		const { blob, w, h, quality } = asIs ? { blob: asIs, w: fileW, h: fileH, quality: save.quality } : (end.file ?? (await write(end.picture, save)));
		this.#tell({ kind: 'made', key: keys.at(-1)!, save, blob, w, h, quality, same, note: end.note, n: o.n });
		this.#chain.trim(o.room, keep);
	}
}

export function serve(tell: Tell): (message: ToWorker) => void {
	const asked = new Map<string, Array<(picture: ImageBitmap | null) => void>>();
	const ask: Ask = (id) => new Promise((done) => {
		const others = asked.get(id);
		if (others) return void others.push(done);
		asked.set(id, [done]);
		tell({ kind: 'open', id });
	});
	const look = new Look(tell, ask);
	const make = new Make(tell, ask);
	const looks = new Latest(look.order);
	const makes = new Latest(make.order);
	return (m) => {
		if (m.kind === 'look') void looks.order(m);
		else if (m.kind === 'make') void makes.order(m);
		else if (m.kind === 'stop') void makes.order(null);
		else if (m.kind === 'begin') void look.begin(m);
		else {
			for (const done of asked.get(m.id) ?? []) done(m.picture);
			asked.delete(m.id);
		}
	};
}
