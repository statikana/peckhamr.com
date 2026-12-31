<script lang="ts">
	/** The part of the picture that a step is limited to. */
	import type { Area } from '../stack.ts';
	import Frame from './Frame.svelte';
	import type { Stage } from './stage.svelte.ts';

	let { area, size, stage, set }: { area: Area; size: { w: number; h: number }; stage: Stage; set: (area: Area, more?: boolean) => void } = $props();
</script>

<Frame rect={area} {size} {stage} set={(r, more) => set({ ...area, ...r }, more)}>{#if area.shape === 'oval'}<div></div>{/if}</Frame>

<style>
	div { position: absolute; inset: 0; border: 1.5px dashed #fff; border-radius: 50%; filter: drop-shadow(0 0 1px rgba(0, 0, 0, 0.9)); }
</style>
