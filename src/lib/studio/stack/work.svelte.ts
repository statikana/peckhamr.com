/** What's being worked on: the file, its stack, and what the page has to know about both. */
import type { PictureAction } from './action.ts';
import { Editor } from './editor.svelte.ts';
import { Engine, type Small } from './engine/engine.svelte.ts';
import type { Source } from './engine/talk.ts';
import { keysOf, type Step } from './stack.ts';
import type { Look } from './ui/Card.svelte';
import { PARTS, type Part } from './ui/parts.ts';
import { Stage } from './ui/stage.svelte.ts';
import { pixels } from './ui/words.ts';

export class Work {
	editor = new Editor();
	engine = new Engine();
	stage = new Stage(this.engine);
	source = $state.raw<Source | null>(null);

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
			mine: this.#mine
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
