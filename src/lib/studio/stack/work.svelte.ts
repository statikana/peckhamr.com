/** What's being worked on: the file, its stack, and what the page has to know about both. */
import { startValues, type PictureAction } from './action.ts';
import { Editor } from './editor.svelte.ts';
import { Engine, type Small } from './engine/engine.svelte.ts';
import type { Source } from './engine/talk.ts';
import { All } from './all.svelte.ts';
import { drawPage, openPdf, pagesInRange } from '../pdfjs.ts';
import { byId } from './actions/index.ts';
import { keysOf, type Step } from './stack.ts';
import type { Look } from './ui/Card.svelte';
import { PARTS, type Part } from './ui/parts.ts';
import { Stage } from './ui/stage.svelte.ts';
import { pixels, stem } from './ui/words.ts';
import { SvelteMap } from 'svelte/reactivity';

const newId = () => Math.random().toString(36).slice(2);
export const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
/** A PDF opened by itself: which of its pages, and how sharp. */
export interface Pdf {
	file: File;
	doc: any;
	pages: number;
	range: string;
	dpi: number;
}
/** How long a picture in the strip is, at twice its size on the screen. */
const THUMB = 120;

export class Work {
	editor = new Editor();
	engine = new Engine();
	stage = new Stage(this.engine);
	source = $state.raw<Source | null>(null);
	/** Everything that's open: files, and pages of PDFs. All get the same stack. */
	items = $state.raw<Source[]>([]);
	thumbs = new SvelteMap<string, ImageBitmap | null>();
	pdf = $state.raw<Pdf | null>(null);
	/** Where in Cosmo it came from: results go back next to it. */
	cosmo = $state.raw<{ id: string; folder: string } | null>(null);
	/** What only the person whose site it is can do. The server checks it too. */
	owner = $state(false);
	rig = $state(false);
	all = new All(this);

	/** With the saving at its end that nobody sees. */
	steps = $derived(this.engine.steps(this.editor.steps));
	/** The first is the file as it came, then one for each step. */
	keys = $derived(this.source ? [this.source.id, ...keysOf(this.source.id, this.steps)] : []);
	/** The card's own state for its parts, new whenever another one opens. */
	#mine = $derived.by(() => {
		void this.editor.open;
		const mine = $state<Part['mine']>({});
		return mine;
	});
	step = $derived(this.editor.steps[this.editor.at] as Step | undefined);
	/** For the open card's parts. */
	part = $derived.by<Part | null>(() => {
		const { step } = this;
		if (!step) return null;
		const { id } = step;
		return {
			step,
			set: (values, more) => this.editor.set(id, values, more),
			stage: this.stage,
			size: this.#sizeAfter(this.editor.at),
			mine: this.#mine,
			work: this
		};
	});
	/** What the stage shows: the picture after how many steps. */
	at = $derived.by<number | 'end'>(() => {
		const { open, at } = this.editor;
		if (this.stage.holding || open === 'file') return 0;
		if (!this.step) return 'end';
		const shows = this.stage.picking?.before ? 'before' : (PARTS[this.step.do]?.shows?.(this.#mine) ?? 'after');
		return shows === 'before' ? at : at + 1;
	});

	open(source: Source, steps?: Step[]) {
		this.source = source;
		if (steps) this.editor.reset(steps);
		this.editor.open = 'result';
		this.stage.view.all();
	}

	/** Files from the person. The stack is a new one, or the one that's given. */
	async load(files: File[], steps: Step[] = [], cosmo: Work['cosmo'] = null) {
		const items: Source[] = [];
		let pdf: Pdf | null = null;
		for (const file of files) {
			if (!isPdf(file)) items.push({ id: newId(), name: file.name, file });
			else {
				const doc = await openPdf(file).catch(() => {
					throw new Error(`${file.name} can’t be opened. It may be broken, or locked with a password`);
				});
				const it = { file, doc, pages: doc.numPages as number, range: '', dpi: 150 };
				if (files.length === 1) pdf = it;
				items.push(...this.#pages(it));
			}
		}
		if (!items.length) return;
		this.engine.makers = new Map([...this.engine.makers].filter(([id]) => items.some((i) => i.id === id)));
		this.pdf = pdf;
		this.cosmo = cosmo;
		this.items = items;
		this.open(items[0], steps);
		void this.#draw();
	}
	#pages({ file, doc, pages, range, dpi }: Pdf): Source[] {
		const chosen = pagesInRange(range, pages);
		return (chosen.length ? chosen : Array.from({ length: pages }, (_, i) => i + 1)).map((n) => {
			const id = newId();
			this.engine.makers.set(id, async () => createImageBitmap(await drawPage(doc, n, dpi)));
			return { id, name: pages > 1 ? `${stem(file.name)} p${n}.pdf` : file.name };
		});
	}
	setPdf(more: Partial<Pick<Pdf, 'range' | 'dpi'>>) {
		if (!this.pdf) return;
		const at = this.items.findIndex((i) => i.id === this.source?.id);
		this.pdf = { ...this.pdf, ...more };
		this.items = this.#pages(this.pdf);
		this.show(this.items[Math.min(at, this.items.length - 1)]);
		void this.#draw();
	}
	/** Another one of them, with the card that's open still open. */
	show(source: Source) {
		this.source = source;
		this.stage.view.all();
	}
	/** Earlier or later in the row, which is the order in a PDF. */
	shift(by: -1 | 1) {
		const from = this.items.findIndex((i) => i.id === this.source?.id);
		if (from < 0 || !this.items[from + by]) return;
		this.items = this.items.with(from, this.items[from + by]).with(from + by, this.items[from]);
	}
	leaveOut() {
		const from = this.items.findIndex((i) => i.id === this.source?.id);
		if (this.items.length < 2) return;
		this.items = this.items.toSpliced(from, 1);
		this.show(this.items[Math.min(from, this.items.length - 1)]);
	}
	/** Another file in its place, like what the rig made of one that can't be opened here. */
	swap(file: File) {
		const it = { id: newId(), name: file.name, file };
		this.items = this.items.map((i) => (i.id === this.source?.id ? it : i));
		this.show(it);
	}
	/** The strip's pictures, one after the other: all at once would fill the memory. */
	async #draw() {
		const { items } = this;
		for (const [id, picture] of this.thumbs) if (!items.some((i) => i.id === id)) (picture?.close(), this.thumbs.delete(id));
		if (items.length < 2) return;
		for (const { id, file } of items) {
			if (this.thumbs.has(id)) continue;
			const picture = await (file ? createImageBitmap(file) : this.engine.makers.get(id)!()).catch(() => null);
			const k = picture ? THUMB / Math.max(picture.width, picture.height) : 0;
			const small = picture && (await createImageBitmap(picture, { resizeWidth: Math.max(1, Math.round(picture.width * k)), resizeHeight: Math.max(1, Math.round(picture.height * k)), resizeQuality: 'medium' }).catch(() => null));
			picture?.close();
			if (this.items !== items && !this.items.some((i) => i.id === id)) return void small?.close();
			this.thumbs.set(id, small);
		}
	}
	/** The steps before the one at `at`, as a picture for something else to work with. */
	upTo = (source: Source, at: number) => this.engine.of(source, [...this.editor.steps.slice(0, at), { id: 'png', do: 'convert', on: true, values: { ...startValues(byId.get('convert')!), to: 'png' } }]);

	/** Tells the engine what's to be seen. For an $effect: it does this whenever one of these changes. */
	look() {
		const { source, at } = this;
		if (!source) return;
		const { stageW, stageH, dense, scale } = this.stage.view;
		if (!stageW) return;
		// In steps, so a scrollbar that comes and goes doesn't start everything over.
		const longest = Math.ceil((Math.max(stageW, stageH) * dense) / 200) * 200;
		const now = this.editor.open === 'file' ? 0 : this.step ? this.editor.at + 1 : ('end' as const);
		return { source, steps: this.editor.steps, open: this.editor.at, at, also: [now, 0], longest, zoom: scale * dense };
	}

	/** Adds it at the end, or in front of the step at `at`, set to what suits the picture as it is there. */
	async add(action: PictureAction, at = this.editor.steps.length) {
		const before = this.editor.steps.slice(0, at);
		const step = this.editor.add(action, { at });
		if (!this.source) return;
		const better = await this.engine.begin(this.source, before, action.id, step.values);
		this.editor.better(step, better);
	}

	#small = (at: number): Small | undefined => this.engine.small.get(this.keys[at]);
	#sizeAfter(at: number) {
		for (let i = at; i > 0; i--) {
			const small = this.#small(i);
			if (small) return { w: small.w, h: small.h };
		}
		return { w: this.engine.info?.w ?? 1, h: this.engine.info?.h ?? 1 };
	}
	card = (step: Step, at: number): Look => {
		const small = this.#small(at + 1);
		const was = this.#sizeAfter(at);
		return {
			picture: small?.picture,
			size: small && step.on && (small.w !== was.w || small.h !== was.h) ? pixels(small.w, small.h) : '',
			problem: (step.on && small?.problem) || '',
			note: (step.on && small?.note) || '',
			busy: !small && !this.engine.problem
		};
	};
}
