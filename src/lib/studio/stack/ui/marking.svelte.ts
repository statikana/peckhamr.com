/** Marking up: the tool, what's selected, and what a finger, the mouse and the keys do. For Marks.svelte and MarkControls.svelte. */
import { between, broken, COLORS, counted, fewer, handlesOf, letters, moved, MOST_TEXT, pulled, SIZES, smooth, straight, thickness, topAt, touches, type Cover, type Handle, type Kind, type Place, type Shape, type Text, type Way } from '../markup/shapes.ts';
import { measure } from '../markup/paint.ts';
import type { Work } from '../work.svelte.ts';
import type { Part } from './parts.ts';

export type Tool = 'move' | Kind;
export const TOOLS: Record<Tool, { name: string; key: string; does: string; icon: string }> = {
	move: { name: 'Move', key: 'v', does: 'Tap something to select it, or drag it.', icon: 'M5.5 3.5l13 7.6-5.7 1.6-2.9 5.3z' },
	arrow: { name: 'Arrow', key: 'a', does: 'Drag to where it points.', icon: 'M5 19 19 5M9.5 5H19v9.5' },
	line: { name: 'Line', key: 'l', does: 'Drag from one end to the other.', icon: 'M5 19 19 5' },
	box: { name: 'Box', key: 'b', does: 'Drag from corner to corner.', icon: 'M4 6h16v12H4z' },
	oval: { name: 'Oval', key: 'o', does: 'Drag from corner to corner.', icon: 'M20.5 12c0 3.6-3.8 6.5-8.5 6.5S3.5 15.6 3.5 12 7.3 5.5 12 5.500s8.5 2.9 8.5 6.500z' },
	pen: { name: 'Pen', key: 'p', does: 'Draw with your finger or the mouse.', icon: 'M3.5 15.500c2.5-7 6-10.5 7.5-9 2 2-4.5 9-2 10.500s4.5-6 6.5-5c1.5.8-.8 4.5 1 5.3 1.2.5 2.7-.8 4-2.3' },
	marker: { name: 'Highlighter', key: 'h', does: 'Draw over what should stand out.', icon: 'M9 14.5 15.5 5l4.5 3-6.5 9.500zM9 14.500l-1 3.3 2 1.3 3.5-1.600M4 20.500h9' },
	text: { name: 'Text', key: 't', does: 'Tap where it goes, and type.', icon: 'M5 7V5h14v2M12 5v14.500M9 19.500h6' },
	dot: { name: 'Number', key: 'n', does: 'Tap for 1, 2, 3 and so on.', icon: 'M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0zM10 9.500l2.3-1.500v8' },
	cover: { name: 'Cover', key: 'c', does: 'Drag over what nobody should see.', icon: 'M4 6h16v12H4zM4 13l7-7M4 18 16 6M9.5 18 20 7.500M15 18l5-5' }
};
/** The ones that share a color and a thickness. */
const familyOf = (kind: Kind) => (kind === 'marker' || kind === 'cover' ? kind : 'ink');
type Family = ReturnType<typeof familyOf>;
type Look = { color: string; size: number };

const KEY = 'peckhamr-studio-marks';
/** The last ones used. */
class Habits {
	tool = $state<Tool>('arrow');
	looks = $state<Record<Family, Look>>({ ink: { color: COLORS.Red, size: 1 }, marker: { color: COLORS.Yellow, size: 1 }, cover: { color: COLORS.Black, size: 1 } });
	constructor() {
		try {
			const was = JSON.parse(localStorage.getItem(KEY) ?? '{}');
			if (Object.hasOwn(TOOLS, was.tool)) this.tool = was.tool;
			for (const [name, look] of Object.entries(this.looks)) {
				const { color, size } = was.looks?.[name] ?? {};
				if (/^#[0-9a-f]{6}$/.test(color)) look.color = color;
				if (Object.values(SIZES).includes(size)) look.size = size;
			}
		} catch {
			// A private window, or something else wrote there.
		}
	}
	keep() {
		try {
			localStorage.setItem(KEY, JSON.stringify({ tool: this.tool, looks: this.looks }));
		} catch {
			// Then they're only for now.
		}
	}
}
let habits: Habits | undefined;

/** What a finger is doing, from down to up. */
interface Going {
	start: Place;
	/** On the screen. */
	x: number;
	y: number;
	last: Place;
	far: boolean;
	what: 'draw' | 'move' | 'pan' | Handle;
	/** As it was when it was taken hold of. */
	was: Shape | null;
	/** Something was selected or being typed: a tap only lets go of it. */
	busy: boolean;
	points: number[];
}

export class Marking {
	#work: Work;
	habits = (habits ??= new Habits());
	/** For covers. It isn't remembered: solid is what's safe. */
	way = $state<Way>('solid');
	/** Which one is selected. */
	at = $state<number | null>(null);
	/** The one in hand, not in the stack yet. */
	held = $state.raw<{ at: number; shape: Shape } | null>(null);
	/** The selected text is being typed. */
	typing = $state(false);
	/** Opens the keyboard. It has to happen within the tap itself, or a phone won't. */
	focus = () => {};
	#going: Going | null = null;
	/** What was last put into the stack from here. */
	#own: Shape[] | null = null;

	constructor(work: Work) {
		this.#work = work;
	}
	get #size() {
		return this.#work.part!.size;
	}
	get #view() {
		return this.#work.stage.view;
	}
	kept = $derived.by(() => (this.#work.part?.step.values.shapes ?? []) as Shape[]);
	/** All of them, the one in hand included. */
	shapes = $derived(this.held ? this.kept.toSpliced(this.held.at, 1, this.held.shape) : this.kept);
	selected = $derived(this.at === null ? null : (this.shapes[this.at] ?? null));
	tool = $derived(this.habits.tool);
	/** What the color and thickness buttons are about. */
	kind = $derived<Kind | null>(this.selected?.kind ?? (this.tool === 'move' ? null : this.tool));
	look = $derived<Look>(this.selected ?? this.habits.looks[familyOf(this.kind ?? 'arrow')]);

	#put(shapes: Shape[], more = false) {
		this.#own = counted(shapes);
		this.#work.part?.set({ shapes: this.#own }, more);
	}
	/** Undo, redo, or another stack: what was selected may be something else now. */
	check() {
		if (this.#own === this.kept) return;
		this.#own = this.kept;
		this.at = this.held = null;
		this.typing = false;
	}

	// ------------------------------------------------------------ buttons
	use(tool: Tool) {
		this.letGo();
		this.habits.tool = tool;
		this.habits.keep();
	}
	set(look: Partial<Look>, more = false) {
		if (this.selected) this.#change({ ...this.selected, ...look } as Shape, more);
		Object.assign(this.habits.looks[familyOf(this.kind ?? 'arrow')], look);
		if (!more) this.habits.keep();
	}
	setWay(way: Way) {
		this.way = way;
		if (this.selected?.kind === 'cover') this.#change({ ...this.selected, way });
	}
	#change(shape: Shape, more = false) {
		if (this.held) this.held = { ...this.held, shape };
		else if (this.at !== null) this.#put(this.kept.with(this.at, shape), more);
	}
	letGo() {
		this.finish();
		this.at = null;
	}
	remove() {
		if (this.at === null) return;
		const { at } = this;
		this.at = null;
		this.#put(this.kept.toSpliced(at, 1));
	}
	copy() {
		const { selected } = this;
		if (!selected || this.at === null) return;
		const by = 24 / this.#view.scale;
		const next = moved(selected, by / this.#size.w, by / this.#size.h, this.#size, measure);
		this.#add(next.kind === 'dot' ? { ...next, n: Infinity } : next);
	}
	#add(shape: Shape, more = false) {
		const at = this.kept.length;
		this.#put([...this.kept, shape], more);
		this.at = at;
	}
	front() {
		if (this.at === null || this.at === this.kept.length - 1) return;
		const { at } = this;
		this.at = this.kept.length - 1;
		this.#put([...this.kept.toSpliced(at, 1), this.kept[at]]);
	}
	/** Arrow keys: a pixel of the screen, or ten. */
	nudge(x: number, y: number) {
		if (!this.selected) return;
		const { scale } = this.#view;
		const least = Math.max(1, Math.round(1 / scale));
		this.#change(moved(this.selected, (x * least) / this.#size.w, (y * least) / this.#size.h, this.#size, measure), true);
	}

	// ------------------------------------------------------------ text
	type() {
		if (this.selected?.kind !== 'text') return;
		this.typing = true;
		this.focus();
	}
	typed(text: string) {
		const { selected: s } = this;
		if (s?.kind !== 'text') return;
		const high = letters(s, this.#size);
		const { w, h } = this.#size;
		const all = broken(text.slice(0, MOST_TEXT), (w * 0.96) / high, (line) => measure(line).w);
		const box = measure(all);
		// What would run off the edge moves back in.
		const held = (at: number, long: number) => Math.min(at, Math.max(0.01, 0.99 - long));
		const shape = { ...s, text: all, x: held(s.x, (box.w * high) / w), y: held(s.y, (box.h * high) / h) };
		// A new one is only in the stack once there's something to read.
		if (!this.held) this.#change(shape, true);
		else if (all.trim()) {
			this.held = null;
			this.#add(shape, true);
		} else this.held = { ...this.held, shape };
	}
	/** Done typing. One without a letter goes. */
	finish() {
		// The card can be closed already, with what was typed in the stack.
		if (!this.typing || !this.#work.part) return;
		this.typing = false;
		const { selected: s } = this;
		if (this.held) this.held = this.at = null;
		else if (s?.kind === 'text' && !s.text.trim()) this.remove();
		else this.#put(this.kept);
	}

	// ------------------------------------------------------------ one finger, or the mouse
	/** How far off still counts, in the picture's pixels. */
	#reach = (e: PointerEvent) => (e.pointerType === 'mouse' ? 7 : 20) / this.#view.scale;
	/** For Marks.svelte, which draws them. */
	handles = $derived(this.selected && !this.typing ? handlesOf(this.selected, this.#size, 34 / this.#view.scale, measure) : []);

	#grabbed(at: Place, e: PointerEvent): Going['what'] | null {
		const [reach, { w, h }] = [this.#reach(e), this.#size];
		if (!this.selected) return null;
		const near = this.handles.map((k) => ({ name: k.name, far: Math.hypot((k.x - at.x) * w, (k.y - at.y) * h) })).sort((a, b) => a.far - b.far)[0];
		// On something small the handles leave its middle free.
		const middle = near && touches(this.selected, at, this.#size, 0, measure) && !('from' in this.selected) ? reach * 0.6 : reach * 1.2;
		if (near && near.far <= middle) return near.name;
		return touches(this.selected, at, this.#size, reach * 0.6, measure) ? 'move' : null;
	}
	down = (at: Place, e: PointerEvent) => {
		const busy = this.typing || this.at !== null;
		const grabbed = this.#grabbed(at, e);
		if (this.typing && grabbed !== 'move') this.finish();
		let what: Going['what'] = grabbed ?? 'draw';
		if (!grabbed && this.tool === 'move') {
			const found = topAt(this.kept, at, this.#size, this.#reach(e), measure);
			if (found >= 0) {
				this.at = found;
				what = 'move';
			} else what = 'pan';
		}
		this.#going = { start: at, x: e.clientX, y: e.clientY, last: at, far: false, what, was: what === 'draw' ? null : this.selected, busy, points: [at.x, at.y] };
	};
	move = (at: Place, e: PointerEvent) => {
		const g = this.#going;
		if (!g) return;
		if (!g.far && Math.hypot(e.clientX - g.x, e.clientY - g.y) < (e.pointerType === 'mouse' ? 3 : 7)) return;
		if (!g.far && this.typing) this.finish();
		if (!g.far && g.what === 'draw') this.at = null;
		g.far = true;
		if (g.what === 'pan') {
			this.#view.move(e.clientX - g.x, e.clientY - g.y);
			Object.assign(g, { x: e.clientX, y: e.clientY });
			return;
		}
		if (g.what === 'draw') {
			const shape = this.#drawn(g, at, e);
			if (shape) this.held = { at: this.kept.length, shape };
		} else if (g.was && this.at !== null) {
			const shape = g.what === 'move' ? moved(g.was, at.x - g.start.x, at.y - g.start.y, this.#size, measure) : pulled(g.was, g.what, at, this.#size, e.shiftKey, measure);
			this.held = { at: this.at, shape };
		}
		g.last = at;
	};
	#drawn(g: Going, at: Place, e: PointerEvent): Shape | null {
		const kind = this.tool as Kind;
		const look = $state.snapshot(this.habits.looks[familyOf(kind)]);
		const { start } = g;
		if (kind === 'arrow' || kind === 'line') return { kind, from: start, to: e.shiftKey ? straight(start, at, this.#size) : at, ...look };
		if (kind === 'box' || kind === 'oval') return { kind, ...between(start, at, this.#size, e.shiftKey), ...look };
		if (kind === 'cover') return { kind, way: this.way, ...between(start, at, this.#size, e.shiftKey), ...look };
		if (kind === 'dot') return { kind, ...at, n: this.#next, ...look };
		if (kind === 'text') return null;
		if (e.shiftKey) {
			const end = straight(start, at, this.#size);
			g.points = [start.x, start.y, end.x, end.y];
		} else {
			// A fast finger has been at more places than it's told about.
			const { wide, high } = this.#view;
			const all = e.getCoalescedEvents?.() ?? [];
			for (const c of all.length ? all : [e]) {
				const [x, y] = [at.x + (c.clientX - e.clientX) / wide, at.y + (c.clientY - e.clientY) / high];
				const [px, py] = g.points.slice(-2);
				if (Math.hypot((x - px) * wide, (y - py) * high) >= 1.5) g.points.push(x, y);
			}
		}
		return { kind, points: smooth(g.points), ...look };
	}
	get #next() {
		return this.kept.filter((s) => s.kind === 'dot').length + 1;
	}
	up = (at: Place, e: PointerEvent) => {
		const g = this.#going;
		this.#going = null;
		if (!g) return;
		if (!g.far) return this.#tap(g, at, e);
		if (g.what === 'draw' && this.tool === 'text') return this.#write(at);
		const { held } = this;
		this.held = null;
		if (!held) return;
		if (g.what !== 'draw') return this.#put(this.kept.with(held.at, held.shape));
		let { shape } = held;
		if ('points' in shape) shape = { ...shape, points: fewer(shape.points, this.#size, 0.35 / this.#view.scale) };
		if ('w' in shape && (shape.w * this.#view.wide < 4 || shape.h * this.#view.high < 4)) return;
		this.#add(shape);
		// The next one can start right here, on top of it.
		if (shape.kind === 'pen' || shape.kind === 'marker' || shape.kind === 'dot') this.at = null;
	};
	#tap(g: Going, at: Place, e: PointerEvent) {
		// A second tap on a text changes it.
		if (g.what === 'move' && this.selected?.kind === 'text' && g.busy) return this.type();
		if (g.what !== 'draw' && g.what !== 'pan') return;
		const found = topAt(this.kept, at, this.#size, this.#reach(e), measure);
		// Dots may lie on what's already there.
		if (found >= 0 && !(this.tool === 'dot' && !g.busy && this.kept[found].kind !== 'dot')) this.at = found;
		else if (g.busy) this.at = null;
		else if (this.tool === 'text') this.#write(at);
		else if (this.tool === 'dot') {
			this.#add({ kind: 'dot', ...at, n: this.#next, ...$state.snapshot(this.habits.looks.ink) });
			this.at = null;
		} else if (this.tool === 'pen') {
			this.#add({ kind: 'pen', points: [at.x, at.y], ...$state.snapshot(this.habits.looks.ink) });
			this.at = null;
		}
	}
	#write({ x, y }: Place) {
		const look = $state.snapshot(this.habits.looks.ink);
		const high = letters(look, this.#size);
		const shape: Text = { kind: 'text', x, y: y - (high * 0.6) / this.#size.h, text: '', ...look };
		this.at = this.kept.length;
		this.held = { at: this.at, shape };
		this.type();
	}
	cancel = () => {
		this.#going = this.held = null;
	};
	cursor = $state('crosshair');
	hover = (at: Place | null, e: PointerEvent) => {
		const grabbed = at && this.#grabbed(at, e);
		const over = at && !grabbed && this.tool === 'move' && topAt(this.kept, at, this.#size, this.#reach(e), measure) >= 0;
		this.cursor = grabbed === 'move' || over ? 'move' : grabbed ? (CURSORS[grabbed] ?? 'grab') : this.tool === 'move' ? 'default' : this.tool === 'text' ? 'text' : 'crosshair';
	};

	// ------------------------------------------------------------ keys
	key = (e: KeyboardEvent) => {
		const on = e.target as HTMLElement;
		if (e.defaultPrevented || on.closest?.('input, textarea, select, dialog, [role=menu], .grip')) return;
		const key = e.key.toLowerCase();
		const way = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
		const done = () => e.preventDefault();
		if (e.ctrlKey || e.metaKey) {
			if (key === 'd' && !e.altKey && this.selected) (done(), this.copy());
			return;
		}
		if (e.altKey) return;
		if (this.selected) {
			if (way) return void (done(), this.nudge(way[0] * (e.shiftKey ? 10 : 1), way[1] * (e.shiftKey ? 10 : 1)));
			if (key === 'delete' || key === 'backspace') return void (done(), this.remove());
			if (key === 'escape') return void (done(), this.letGo());
			if (key === 'enter' && this.selected.kind === 'text' && !on.closest?.('button, a')) return void (done(), this.type());
		}
		const tool = (Object.keys(TOOLS) as Tool[]).find((t) => TOOLS[t].key === key);
		if (tool && !e.repeat) (done(), this.use(tool));
	};
}
const CURSORS: Partial<Record<string, string>> = { nw: 'nwse-resize', se: 'nwse-resize', size: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };

const all = new WeakMap<object, Marking>();
/** The same one for the part on the picture and the one on the card, and for another view with the same card open. */
export function markingOf({ mine, work }: Part): Marking {
	// By itself, or it would stop with the first of them that goes.
	if (!all.has(mine)) $effect.root(() => void all.set(mine, new Marking(work)));
	return all.get(mine)!;
}
