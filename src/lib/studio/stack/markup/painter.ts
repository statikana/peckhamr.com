/**
 * Marks on the stage, with nothing drawn twice: the picture and what lies still are kept as one layer, and
 * only the thing in hand, and what's in front of it, is drawn anew for every move.
 */
import { pixelsOf, type AnyCanvas } from '../engine/canvas.ts';
import type { Pixels } from '../pixels/pixels.ts';
import type { Under } from '../ui/stage.svelte.ts';
import { paint, patchOf, type Sheet } from './paint.ts';
import type { Cover, Shape } from './shapes.ts';

/** How long the copy is that covers are worked out from. What they show is coarse anyway. */
const COARSE = 900;

export class Painter {
	#layer: { ctx: CanvasRenderingContext2D; of: unknown[]; still: Shape[] } | null = null;
	#copy: { of: ImageBitmap; pixels: Pixels } | null = null;
	#patches = new WeakMap<Cover, { of: ImageBitmap; patch: AnyCanvas | null }>();

	/** `held`: which one is being changed; the ones before it lie still. */
	draw(ctx: CanvasRenderingContext2D, under: Under, shapes: Shape[], held: number) {
		const { shown, box, squares } = under;
		const { width, height } = ctx.canvas;
		const sheet: Sheet = {
			to: { w: box[2], h: box[3] },
			full: shown,
			patch: (s) => this.#patch(s, under),
			clear(x, y, w, h) {
				// `this` has the picture's corner at 0, 0, and the squares go by the screen's.
				at.save();
				at.fillStyle = squares;
				at.fillRect(x, y, w, h);
				at.restore();
			}
		};
		let at = ctx;
		const on = (to: CanvasRenderingContext2D, some: Shape[]) => {
			at = to;
			to.save();
			to.beginPath();
			to.rect(...box);
			to.clip();
			to.translate(box[0], box[1]);
			paint(to, some, sheet);
			to.restore();
		};
		const still = shapes.slice(0, held);
		const of = [shown.picture, squares, width, height, ...box];
		const layer = this.#layer;
		if (!layer || of.some((v, i) => v !== layer.of[i]) || still.length !== layer.still.length || still.some((s, i) => s !== layer.still[i])) {
			const own = layer?.ctx ?? document.createElement('canvas').getContext('2d')!;
			if (own.canvas.width !== width || own.canvas.height !== height) Object.assign(own.canvas, { width, height });
			else own.clearRect(0, 0, width, height);
			under.draw(own);
			on(own, still);
			this.#layer = { ctx: own, of, still };
		}
		ctx.drawImage(this.#layer!.ctx.canvas, 0, 0);
		on(ctx, shapes.slice(held));
	}

	#patch(s: Cover, { shown }: Under): AnyCanvas | null {
		if (s.way === 'solid') return null;
		const kept = this.#patches.get(s);
		if (kept?.of === shown.picture) return kept.patch;
		if (this.#copy?.of !== shown.picture) {
			const { picture } = shown;
			const k = Math.min(1, COARSE / Math.max(picture.width, picture.height));
			this.#copy = { of: picture, pixels: pixelsOf(picture, picture, Math.max(1, Math.round(picture.width * k)), Math.max(1, Math.round(picture.height * k))) };
		}
		const patch = patchOf(s, this.#copy.pixels, shown);
		this.#patches.set(s, { of: shown.picture, patch });
		return patch;
	}
}
