/**
 * Photos of pages on their way into the document at /tex. For Ryan only: it's his GPU that reads them
 * (routes/api/tex). Each keeps the spot where the cursor was when it was taken, whatever is typed
 * meanwhile, and goes in there in one step, so one undo takes it out. They're read one after the other.
 * The photo stays next to it to compare until it's closed, and isn't kept anywhere else.
 */
import { jsonLines } from '../cosmo/rig/paths';
import { inBase64, smallPhoto } from '../photo';
import type { Reading } from '../server/studio/handwriting';
import { fitted, followed, shifted, spotNear, type Span } from './place';

/** The model looks at 2.1 megapixels at most, which for a page is 1,700 pixels high. The rest is for looking closer yourself. */
const LONGEST = 2000;

export interface Trouble extends Span {
	says: string;
	needs?: string;
}

export class Photo {
	readonly file: File;
	/** The picture as it's shown and read, once it's been made smaller. */
	url = $state('');
	#picture: Blob | null = null;
	#turns = 0;

	state = $state<'waiting' | 'reading' | 'read' | 'stopped' | 'failed'>('waiting');
	/** Something in it wouldn't have built, so it's being read once more. */
	twice = $state(false);
	since = $state(0);
	error = $state('');
	/** Where its text is, or where it goes. */
	span = $state.raw<Span>({ from: 0, to: 0 });
	/** The lines in it that won't build. */
	troubles = $state.raw<Trouble[]>([]);

	stop = new AbortController();
	/** The page was out of sight while it was read. */
	hid = false;
	/** From another document, so it has no spot in this one. */
	loose = false;

	constructor(file: File, at: number) {
		this.file = file;
		this.span = { from: at, to: at };
	}
	get isIn() {
		return this.span.to > this.span.from;
	}
	async picture(): Promise<Blob> {
		if (this.#picture) return this.#picture;
		const turns = this.#turns;
		const picture = await smallPhoto(this.file, LONGEST, { turns });
		if (turns !== this.#turns) return this.picture();
		this.forget();
		this.url = URL.createObjectURL(picture);
		return (this.#picture = picture);
	}
	turn() {
		this.#turns = (this.#turns + 1) % 4;
		this.#picture = null;
	}
	forget() {
		if (this.url) URL.revokeObjectURL(this.url);
		this.url = '';
		this.#picture = null;
	}
}

/** The document it all goes into. */
export interface Editor {
	text(): string;
	cursor(): number;
	/** Changes it in one step for undo (textarea.ts). */
	put(from: number, to: number, text: string): void;
	/** Its id, when it's in Cosmo. */
	file(): string | undefined;
	/** Something was put in. */
	arrived(at: number): void;
}

export class Handwriting {
	photos = $state<Photo[]>([]);
	shown = $state<Photo | null>(null);
	#editor: Editor;
	/** The document as this last saw it. Null: another one is being opened. */
	#text: string | null = null;
	#busy = false;

	constructor(editor: Editor) {
		this.#editor = editor;
	}

	/** Reads them, for where the cursor is now. */
	take(files: File[]) {
		if (!files.length) return;
		const at = spotNear(this.#editor.text(), this.#editor.cursor());
		const added = files.map((f) => new Photo(f, at));
		this.photos.push(...added);
		this.shown = added[0];
		void this.#next();
	}

	/** Called on every change of the document: by typing, undo, or anything else. */
	edited(now = this.#editor.text(), cursor = this.#editor.cursor()) {
		const was = this.#text;
		this.#text = now;
		if (was === null || was === now || !this.photos.length) return;
		const all = followed(this.photos.flatMap((p) => [p.span, ...p.troubles]), was, now, cursor);
		let i = 0;
		for (const p of this.photos) {
			p.span = all[i++];
			p.troubles = p.troubles.map((t) => ({ ...t, ...all[i++] }));
		}
	}

	/** Another document takes this one's place. What's in here is done with, what isn't yet waits for a tap. */
	leave() {
		for (const p of [...this.photos]) {
			if (p.span.text) this.close(p);
			else {
				this.stop(p);
				p.loose = true;
			}
		}
		this.#text = null;
	}

	stop(p: Photo) {
		p.stop.abort();
		if (p.state === 'waiting' || p.state === 'reading') p.state = 'stopped';
	}
	again(p: Photo) {
		if (p.loose) {
			const at = spotNear(this.#editor.text(), this.#editor.cursor());
			p.span = { from: at, to: at };
			p.loose = false;
		}
		p.state = 'waiting';
		void this.#next();
	}
	/** A quarter to the right. What's being read lying down starts over. */
	turn(p: Photo) {
		p.turn();
		if (p.state === 'reading' || p.state === 'waiting') {
			this.stop(p);
			this.again(p);
		} else void p.picture().catch(() => {});
	}
	takeOut(p: Photo) {
		this.edited();
		const { from, to, text } = p.span;
		// Between two other pages, the space around it is theirs too.
		const between = this.photos.some((o) => o !== p && o.isIn && (o.span.from === to || o.span.to === from)) && /^\S\S$/.test(this.#text!.slice(from - 1, from) + this.#text!.slice(to, to + 1));
		this.#put(p, from, to, between ? '\n\n' : '');
		p.span = { from, to: from, text };
		p.troubles = [];
	}
	close(p: Photo) {
		const i = this.photos.indexOf(p);
		if (i < 0) return;
		p.stop.abort();
		this.photos.splice(i, 1);
		if (this.shown === p) this.shown = this.photos[Math.min(i, this.photos.length - 1)] ?? null;
		p.forget();
	}
	/** Loads a package in the preamble, for something that needs it. */
	load(name: string) {
		const text = this.#editor.text();
		const head = text.slice(0, Math.max(0, text.indexOf('\\begin{document}')));
		const last = [...head.matchAll(/^[^%\n]*\\(?:documentclass|usepackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*\}.*$/gm)].pop();
		if (last) this.#editor.put(last.index + last[0].length, last.index + last[0].length, `\n\\usepackage{${name}}`);
	}

	async #next() {
		if (this.#busy) return;
		this.#busy = true;
		const gone = () => document.hidden && this.photos.forEach((p) => (p.hid = true));
		document.addEventListener('visibilitychange', gone);
		for (let p; (p = this.photos.find((p) => p.state === 'waiting')); ) await this.#read(p);
		document.removeEventListener('visibilitychange', gone);
		this.#busy = false;
	}

	async #read(p: Photo) {
		Object.assign(p, { state: 'reading', twice: false, error: '', since: Date.now(), hid: document.hidden, stop: new AbortController() });
		const { signal } = p.stop;
		try {
			const photo = await inBase64(await p.picture());
			this.edited();
			const { from, to } = p.span;
			const text = this.#editor.text();
			const res = await fetch('/api/tex', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ photo, source: text.slice(0, from) + text.slice(to), at: from, file: this.#editor.file() }),
				signal
			});
			if (!res.headers.get('content-type')?.includes('ndjson')) throw new Error((await res.json().catch(() => null))?.error || `The site answered ${res.status}`);
			let got: Reading | null = null;
			for await (const l of jsonLines<Partial<Reading> & { again?: boolean; error?: string }>(res)) {
				if (l.error) throw new Error(l.error);
				if (l.again) p.twice = true;
				if (l.tex) got = { tex: l.tex, troubles: l.troubles ?? [] };
			}
			if (signal.aborted) return;
			if (!got) throw new TypeError('It broke off');
			this.#arrive(p, got);
			p.state = 'read';
		} catch (err) {
			// Stopped, turned or closed: whoever did that has said what it is now.
			if (signal.aborted) return;
			if (err instanceof TypeError && p.hid) {
				// A phone that's put away hangs up. It starts over once it's back.
				await inSight();
				if (p.state === 'reading') p.state = 'waiting';
				return;
			}
			p.state = 'failed';
			p.error = err instanceof TypeError ? 'The connection to the site is gone.' : (err as Error).message;
		}
	}

	#arrive(p: Photo, { tex, troubles }: Reading) {
		this.edited();
		const { from, to } = p.span;
		const now = this.#text!;
		const without = now.slice(0, from) + now.slice(to);
		// Something may have been typed around it that it can't go into, like a %.
		const at = p.isIn ? from : spotNear(without, from);
		const { text, skip } = fitted(without, at, tex);
		this.#put(p, at, p.isIn ? to : at, text);
		p.span = { from: at, to: at + text.length, text };
		const lines = text.slice(skip).split('\n');
		p.troubles = troubles.map(({ line, ...t }) => {
			const start = at + skip + lines.slice(0, line).join('\n').length + (line ? 1 : 0);
			const words = (lines[line] ?? '').trim();
			const begins = start + (lines[line] ?? '').indexOf(words);
			return { ...t, from: begins, to: begins + words.length, text: words };
		});
		this.#editor.arrived(at + skip);
	}

	#put(by: Photo, from: number, to: number, text: string) {
		this.#editor.put(from, to, text);
		const edit = { from, cut: to - from, put: text.length };
		const mine = this.photos.indexOf(by);
		this.photos.forEach((p, i) => {
			if (p === by) return;
			// The next page of the same few goes after this one.
			p.span = shifted(p.span, edit, i > mine ? 'after' : 'before');
			p.troubles = p.troubles.map((t) => ({ ...t, ...shifted(t, edit) }));
		});
		this.#text = this.#editor.text();
	}
}

const inSight = () =>
	new Promise<void>((done) => {
		const look = () => {
			if (document.hidden) return;
			document.removeEventListener('visibilitychange', look);
			done();
		};
		document.addEventListener('visibilitychange', look);
		look();
	});
