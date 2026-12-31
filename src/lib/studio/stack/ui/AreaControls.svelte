<script lang="ts">
	/** Whether a step is for all of the picture, or only a part. Where that is, is set on the picture (AreaFrame.svelte). */
	import { number } from '../action.ts';
	import { START_AREA, type Area } from '../stack.ts';
	import NumberField from './NumberField.svelte';

	let { area, set }: { area: Area | undefined; set: (area: Area | undefined, more?: boolean) => void } = $props();
	const SOFT = number('Soft edge', 30, { min: 0, max: 100, step: 5, unit: '%', usual: [0, 30, 60, 100] });
	const now = $derived(area?.shape ?? 'all');
	const SHAPES = [['all', 'Everywhere'], ['box', 'In a box'], ['oval', 'In an oval']] as const;
</script>

<div class="where">
	<span class="s-label">Where on the picture</span>
	<div class="s-row" role="radiogroup" aria-label="Where on the picture">
		{#each SHAPES as [shape, label] (shape)}<button type="button" class="s-chip" role="radio" aria-checked={now === shape} onclick={() => set(shape === 'all' ? undefined : { ...(area ?? START_AREA), shape })}>{label}</button>{/each}
		{#if area}<button type="button" class="s-chip" aria-pressed={area.outside} onclick={() => set({ ...area, outside: !area.outside })}>Outside of it</button>{/if}
	</div>
</div>
{#if area}<NumberField kind={SOFT} value={Math.round(area.soft * 100)} set={(v, more) => set({ ...area, soft: v / 100 }, more)} />{/if}

<style>
	.where { display: grid; gap: 0.35rem; }
</style>
