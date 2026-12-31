/**
 * Where the picture is on the stage: how large, and which part. Places on the picture are fractions of it
 * (0 to 1), so they hold for the small copy, the full size and whatever comes later.
 */
export interface Place {
	x: number;
	y: number;
}

/** Room around the picture, for handles on its edge. */
const EDGE = 18;
const MOST_ZOOM = 40;
/** A tiny picture is shown larger, up to about this. */
const TINY = 280;

export class View {
	/** The stage, in CSS pixels. */
	stageW = $state(0);
	stageH = $state(0);
	/** The picture, in its own pixels. */
	w = $state(1);
	h = $state(1);
	/** Pixels of the screen in one of CSS. */
	dense = $state(1);
	/** 1 is all of it. */
	zoom = $state(1);
	/** What's in the middle of the stage. */
	#middle = $state<Place>({ x: 0.5, y: 0.5 });

	/** CSS pixels for one of the picture's when all of it shows. */
	fit = $derived(Math.max(1e-4, Math.min((this.stageW - 2 * EDGE) / this.w, (this.stageH - 2 * EDGE) / this.h, Math.max(1, TINY / Math.max(this.w, this.h)))));
	scale = $derived(this.fit * this.zoom);
	/** Its size on the stage, and where its corner is. */
	wide = $derived(this.w * this.scale);
	high = $derived(this.h * this.scale);
	left = $derived(this.stageW / 2 - this.#held(this.#middle.x, this.wide, this.stageW) * this.wide);
	top = $derived(this.stageH / 2 - this.#held(this.#middle.y, this.high, this.stageH) * this.high);
	/** In percent: 100 is one pixel of the picture on one of the screen. */
	percent = $derived(Math.round(this.scale * this.dense * 100));

	/** What fits stays in the middle. The rest can go a little past its edge, but not away. */
	#held(at: number, size: number, room: number) {
		if (size <= room - EDGE) return 0.5;
		const half = (room / 2 - EDGE) / size;
		return Math.min(1 - half, Math.max(half, at));
	}

	/** On the stage, in CSS pixels. */
	out = (p: Place): Place => ({ x: this.left + p.x * this.wide, y: this.top + p.y * this.high });
	/** On the picture, for a place on the stage. It can be outside of it: less than 0 or more than 1. */
	in = (x: number, y: number): Place => ({ x: (x - this.left) / this.wide, y: (y - this.top) / this.high });

	/** Another picture: the same part of it stays in view. */
	take(w: number, h: number) {
		if (w === this.w && h === this.h) return;
		const scale = this.scale;
		const close = this.zoom > 1.01;
		this.w = w;
		this.h = h;
		if (close) this.zoom = Math.max(1, scale / this.fit);
	}
	/** Closer or further, with what's at this place on the stage staying where it is. */
	zoomBy(by: number, x = this.stageW / 2, y = this.stageH / 2) {
		const at = this.in(x, y);
		const least = Math.min(1, 1 / (this.fit * this.dense));
		this.zoom = Math.min(MOST_ZOOM / (this.fit * this.dense), Math.max(least, this.zoom * by));
		this.#middle = { x: at.x + (this.stageW / 2 - x) / this.wide, y: at.y + (this.stageH / 2 - y) / this.high };
		this.#settle();
	}
	move(dx: number, dy: number) {
		this.#middle = { x: this.#middle.x - dx / this.wide, y: this.#middle.y - dy / this.high };
		this.#settle();
	}
	/** So that a pull past the edge doesn't have to be pulled back first. */
	#settle() {
		this.#middle = { x: this.#held(this.#middle.x, this.wide, this.stageW), y: this.#held(this.#middle.y, this.high, this.stageH) };
	}
	/** This place in the middle, and at least this close. Gives the way back to how it was. */
	show(at: Place, scale: number): () => void {
		const [zoom, middle] = [this.zoom, this.#middle];
		this.zoom = Math.max(this.zoom, scale / this.fit);
		this.#middle = at;
		this.#settle();
		return () => {
			this.zoom = zoom;
			this.#middle = middle;
		};
	}
	all() {
		this.zoom = 1;
		this.#middle = { x: 0.5, y: 0.5 };
	}
	/** One pixel of the picture on one of the screen. */
	actual(x?: number, y?: number) {
		this.zoomBy(1 / (this.scale * this.dense), x, y);
	}
}

/** What a tool does with one finger or the mouse. Places are on the picture, and can be outside of it. */
export interface Tool {
	/** What the pointer looks like over the stage. */
	cursor?: string;
	down?(at: Place, e: PointerEvent): void;
	move?(at: Place, e: PointerEvent): void;
	up?(at: Place, e: PointerEvent): void;
	/** It turned out to be two fingers: forget what `down` began. */
	cancel?(): void;
	/** With a mouse, when no button is down. */
	hover?(at: Place | null, e: PointerEvent): void;
}

/** Two fingers move and zoom the picture, always. One finger is the tool's, or moves the picture when there's none. */
export function fingers(view: View, tool: () => Tool | null, still: { tap?(x: number, y: number): void; hold?(on: boolean): void } = {}) {
	return (node: HTMLElement) => {
		const down = new Map<number, Place>();
		let begun = false;
		let pinched = false;
		let moved = 0;
		let holding: ReturnType<typeof setTimeout> | undefined;
		let held = false;
		const place = (e: PointerEvent) => {
			const box = node.getBoundingClientRect();
			return { x: e.clientX - box.left, y: e.clientY - box.top };
		};
		const release = () => {
			clearTimeout(holding);
			if (held) still.hold?.(false);
			held = false;
		};
		const on = {
			pointerdown(e: PointerEvent) {
				if (e.button > 1 || (e.target as HTMLElement).closest('button, input, textarea, a, select')) return;
				const at = place(e);
				down.set(e.pointerId, at);
				node.setPointerCapture(e.pointerId);
				if (down.size === 1) {
					pinched = false;
					moved = 0;
					begun = !!tool() && e.button === 0;
					if (begun) tool()!.down?.(view.in(at.x, at.y), e);
					else holding = setTimeout(() => still.hold?.((held = true)), 260);
				} else {
					if (begun) tool()?.cancel?.();
					begun = false;
					pinched = true;
					release();
				}
				if (e.pointerType !== 'touch') e.preventDefault();
			},
			pointermove(e: PointerEvent) {
				const at = place(e);
				const from = down.get(e.pointerId);
				if (!from) {
					if (e.pointerType === 'mouse') tool()?.hover?.(view.in(at.x, at.y), e);
					return;
				}
				moved += Math.hypot(at.x - from.x, at.y - from.y);
				if (moved > 6 && !held) clearTimeout(holding);
				if (down.size === 1) {
					if (begun) tool()?.move?.(view.in(at.x, at.y), e);
					else if (!held && !pinched && (moved > 6 || e.pointerType === 'mouse')) view.move(at.x - from.x, at.y - from.y);
				} else if (down.size === 2) {
					const other = [...down].find(([id]) => id !== e.pointerId)![1];
					const [was, is] = [Math.hypot(from.x - other.x, from.y - other.y), Math.hypot(at.x - other.x, at.y - other.y)];
					view.move((at.x - from.x) / 2, (at.y - from.y) / 2);
					if (was > 10 && is > 10) view.zoomBy(is / was, (at.x + other.x) / 2, (at.y + other.y) / 2);
				}
				down.set(e.pointerId, at);
			},
			pointerup(e: PointerEvent) {
				if (!down.delete(e.pointerId)) return;
				const at = place(e);
				if (begun && !down.size) tool()?.up?.(view.in(at.x, at.y), e);
				else if (!down.size && !pinched && !held && moved <= 6) still.tap?.(at.x, at.y);
				if (!down.size) begun = false;
				release();
			},
			pointercancel(e: PointerEvent) {
				if (!down.delete(e.pointerId)) return;
				if (begun) tool()?.cancel?.();
				begun = false;
				release();
			},
			pointerleave: (e: PointerEvent) => void (e.pointerType === 'mouse' && !down.size && tool()?.hover?.(null, e)),
			wheel(e: WheelEvent) {
				e.preventDefault();
				const at = node.getBoundingClientRect();
				// A pinch on a trackpad comes as a wheel with Ctrl, in smaller steps.
				view.zoomBy(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : e.ctrlKey ? 0.01 : 0.002)), e.clientX - at.left, e.clientY - at.top);
			}
		};
		for (const [name, fn] of Object.entries(on)) node.addEventListener(name, fn as EventListener, { passive: false });
		return () => {
			release();
			for (const [name, fn] of Object.entries(on)) node.removeEventListener(name, fn as EventListener);
		};
	};
}
