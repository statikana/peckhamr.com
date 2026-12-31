/** The stage as the cards and the tools see it: what's on it, and who has the finger. */
import type { Shown } from '../engine/engine.svelte.ts';
import { hexOf } from '../pixels/pixels.ts';
import { View, type Place, type Tool } from './view.svelte.ts';

/** Someone wants a color from the picture. */
export interface Picking {
	/** Its place came by a tap or the end of a drag. */
	done(hex: string, at: Place): void;
	/** From the picture as it goes into the open step, not as it comes out. */
	before?: boolean;
	/** What it's for, in a few words. */
	what: string;
}

/** The picture as the stage draws it, for a tool that draws into the same canvas. All in pixels of the screen. */
export interface Under {
	shown: Shown;
	/** Where the picture is: x, y, width, height. */
	box: readonly [number, number, number, number];
	draw(to: CanvasRenderingContext2D): void;
	/** What shows where nothing is. */
	squares: CanvasPattern;
}
export type Paint = (ctx: CanvasRenderingContext2D, under: Under) => void;

export class Stage {
	view = new View();
	/** For one finger or the mouse. Set by a part in ui/parts.ts, with `use`. */
	tool = $state.raw<Tool | null>(null);
	/** Draws the picture together with what's being drawn on it. It's another function whenever it would draw something else. */
	paint = $state.raw<Paint | null>(null);
	picking = $state.raw<Picking | null>(null);
	/** The file as it came shows instead. */
	holding = $state(false);
	/** Whoever makes the picture: the engine, or for a video the one that plays it. */
	engine: { readonly shown: Shown | null };

	constructor(engine: Stage['engine']) {
		this.engine = engine;
	}

	/** Takes the finger until what's given back is called: for an $effect. */
	use(tool: Tool) {
		this.tool = tool;
		return () => {
			if (this.tool === tool) this.tool = null;
		};
	}
	pick(picking: Picking) {
		this.picking = picking;
	}

	#eye: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null = null;
	/** A small piece of what shows, around a place: `size` pixels to each side. */
	around(at: Place, size: number): ImageData | null {
		const shown = this.engine.shown;
		if (!shown) return null;
		this.#eye ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
		const eye = this.#eye;
		eye.canvas.width = eye.canvas.height = size;
		const [x, y] = [Math.floor(at.x * shown.picture.width), Math.floor(at.y * shown.picture.height)];
		const half = size >> 1;
		eye.drawImage(shown.picture, x - half, y - half, size, size, 0, 0, size, size);
		return eye.getImageData(0, 0, size, size);
	}
	/** The color there, or null where there's none: outside, or see-through. */
	colorAt(at: Place): string | null {
		if (at.x < 0 || at.y < 0 || at.x >= 1 || at.y >= 1) return null;
		const [r, g, b, a] = this.around(at, 1)?.data ?? [];
		return a > 8 ? hexOf(r, g, b) : null;
	}
}
