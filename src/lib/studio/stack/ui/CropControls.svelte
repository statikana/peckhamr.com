<script lang="ts">
	/** The usual shapes, and the size in pixels for when it has to be exact. */
	import { cropRectToPixels, fitToRatio, initialCropRect, normRatio, type CropRect } from '../../crop.ts';
	import { number } from '../action.ts';
	import { RATIOS } from '../actions/crop.ts';
	import NumberField from './NumberField.svelte';
	import type { Part } from './parts.ts';

	let { part }: { part: Part } = $props();
	const rect = $derived(part.step.values.rect as CropRect);
	const ratio = $derived(part.step.values.ratio as string);
	const box = $derived(cropRectToPixels(rect, part.size.w, part.size.h));

	function shape(to: string) {
		const r = RATIOS[to];
		// From the frame as it is, or a fresh one when that's still untouched and large.
		const from = rect.w * rect.h > 0.6 ? initialCropRect(part.size.w, part.size.h, r, 1) : rect;
		part.set({ ratio: to, ...(r ? { rect: fitToRatio(from, normRatio(r, part.size.w, part.size.h)) } : {}) });
	}
	function side(to: 'w' | 'h', value: number, more?: boolean) {
		const r = RATIOS[ratio];
		let { w, h } = box;
		if (to === 'w') [w, h] = [value, r ? value / r : h];
		else [w, h] = [r ? value * r : w, value];
		const k = Math.min(1, part.size.w / w, part.size.h / h);
		const [pw, ph] = [(w * k) / part.size.w, (h * k) / part.size.h];
		part.set({ rect: { x: Math.min(rect.x, 1 - pw), y: Math.min(rect.y, 1 - ph), w: pw, h: ph } }, more);
	}
</script>

<div class="s-row" role="radiogroup" aria-label="Shape">
	{#each Object.keys(RATIOS) as r (r)}<button type="button" class="s-chip" role="radio" aria-checked={ratio === r} onclick={() => shape(r)}>{r === 'free' ? 'Any shape' : r}</button>{/each}
</div>
<NumberField kind={number('Width', 1, { min: 1, max: part.size.w, unit: ' px' })} value={box.w} set={(v, more) => side('w', v, more)} />
<NumberField kind={number('Height', 1, { min: 1, max: part.size.h, unit: ' px' })} value={box.h} set={(v, more) => side('h', v, more)} />
<button type="button" class="s-chip" onclick={() => part.set({ ratio: 'free', rect: { x: 0, y: 0, w: 1, h: 1 } })}>All of it</button>
