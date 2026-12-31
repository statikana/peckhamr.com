/** The stack being worked on: its steps, which card is open, and undo. The same for pictures, video and sound. */
import type { Action, Values } from './action.ts';
import { copyOf, newStep, type Area, type Step } from './stack.ts';

const MOST_UNDO = 200;

export class Editor {
	/** Replaced as a whole with every change, never changed inside: that's what makes undo cheap. */
	steps = $state.raw<Step[]>([]);
	/** The card that's open: a step's id, 'file' for the first one, or 'result'. The picture shows that point. */
	open = $state<string>('result');
	#past = $state.raw<Step[][]>([]);
	#future = $state.raw<Step[][]>([]);
	/** The change that's still going on: a number being dragged is one step to undo. */
	#going: string | null = null;

	canUndo = $derived(this.#past.length > 0);
	canRedo = $derived(this.#future.length > 0);
	at = $derived(this.steps.findIndex((s) => s.id === this.open));

	#change(next: Step[], going: string | null = null) {
		if (!going || going !== this.#going) this.#past = [...this.#past.slice(1 - MOST_UNDO), this.steps];
		this.#going = going;
		this.#future = [];
		this.steps = next;
	}
	#with(id: string, change: (s: Step) => Step) {
		return this.steps.map((s) => (s.id === id ? change(s) : s));
	}

	/** Adds it at the end, or in front of the step at `at`, and opens it. */
	add(action: Action, { values, at = this.steps.length }: { values?: Values; at?: number } = {}): Step {
		const step = newStep(action, values);
		this.#change(this.steps.toSpliced(at, 0, step));
		this.open = step.id;
		return step;
	}
	/** Better values for one that was just added, unless it was changed already. No step of its own to undo. */
	better(step: Step, values: Values) {
		if (Object.keys(values).length) this.steps = this.#with(step.id, (s) => (s.values === step.values ? { ...s, values: { ...s.values, ...values } } : s));
	}
	/** Changes some of a step's values. With `more`, what follows for the same step belongs to this change. */
	set(id: string, values: Values, more = false) {
		this.#change(this.#with(id, (s) => ({ ...s, values: { ...s.values, ...values } })), more ? id : this.#going === id ? id : null);
		if (!more) this.#going = null;
	}
	limit(id: string, area: Area | undefined, more = false) {
		this.#change(this.#with(id, ({ area: _, ...s }) => (area ? { ...s, area } : s)), more ? `${id} area` : this.#going === `${id} area` ? `${id} area` : null);
		if (!more) this.#going = null;
	}
	toggle(id: string) {
		this.#change(this.#with(id, (s) => ({ ...s, on: !s.on })));
	}
	move(id: string, to: number) {
		const from = this.steps.findIndex((s) => s.id === id);
		const at = Math.max(0, Math.min(this.steps.length - 1, to));
		if (from < 0 || at === from) return;
		this.#change(this.steps.toSpliced(from, 1).toSpliced(at, 0, this.steps[from]));
	}
	copy(id: string) {
		const at = this.steps.findIndex((s) => s.id === id);
		if (at < 0) return;
		const step = copyOf(this.steps[at]);
		this.#change(this.steps.toSpliced(at + 1, 0, step));
		this.open = step.id;
	}
	remove(id: string) {
		this.#change(this.steps.filter((s) => s.id !== id));
		if (this.open === id) this.open = 'result';
	}
	/** Another stack in its place, or none. */
	replace(steps: Step[]) {
		this.#change(steps);
		this.open = 'result';
	}
	/** For another file: nothing of before stays, undo included. */
	reset(steps: Step[] = []) {
		this.steps = steps;
		this.#past = this.#future = [];
		this.#going = null;
		this.open = 'result';
	}

	undo() {
		const last = this.#past.at(-1);
		if (!last) return;
		this.#future = [...this.#future, this.steps];
		this.#past = this.#past.slice(0, -1);
		this.#go(last);
	}
	redo() {
		const next = this.#future.at(-1);
		if (!next) return;
		this.#past = [...this.#past, this.steps];
		this.#future = this.#future.slice(0, -1);
		this.#go(next);
	}
	#go(steps: Step[]) {
		this.#going = null;
		this.steps = steps;
		if (this.open !== 'file' && this.open !== 'result' && !steps.some((s) => s.id === this.open)) this.open = 'result';
	}
}
