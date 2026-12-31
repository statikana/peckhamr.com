<script lang="ts">
	/** The frame for cropping, in thirds to place things by, and what's cut off is darker. */
	import { normRatio, type CropRect } from '../../crop.ts';
	import { RATIOS } from '../actions/crop.ts';
	import Dim from './Dim.svelte';
	import Frame from './Frame.svelte';
	import type { Part } from './parts.ts';

	let { part }: { part: Part } = $props();
	const rect = $derived(part.step.values.rect as CropRect);
	const ratio = $derived.by(() => {
		const r = RATIOS[part.step.values.ratio as string];
		return r ? normRatio(r, part.size.w, part.size.h) : null;
	});
</script>

<Dim {rect} />
<Frame {rect} {ratio} size={part.size} stage={part.stage} set={(rect, more) => part.set({ rect }, more)}><div class="thirds"></div></Frame>

<style>
	.thirds { position: absolute; inset: 0; background: linear-gradient(90deg, transparent calc(33.33% - 0.5px), rgba(255, 255, 255, 0.45) 0 calc(33.33% + 0.5px), transparent 0 calc(66.66% - 0.5px), rgba(255, 255, 255, 0.45) 0 calc(66.66% + 0.5px), transparent 0), linear-gradient(transparent calc(33.33% - 0.5px), rgba(255, 255, 255, 0.45) 0 calc(33.33% + 0.5px), transparent 0 calc(66.66% - 0.5px), rgba(255, 255, 255, 0.45) 0 calc(66.66% + 0.5px), transparent 0); }
</style>
