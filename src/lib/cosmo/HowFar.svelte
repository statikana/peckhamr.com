<script lang="ts">
	import { howFar, stateOf, type Place } from './playback';

	/** How far a recording was played: a thin line and "23 of 78 min", or a check. Nothing before it's started. */
	let { place }: { place: Place | undefined } = $props();
	const state = $derived(place ? stateOf(place) : 'new');
</script>

{#if place && state === 'started'}
	<span class="far">
		{#if place.length}<span class="line" aria-hidden="true"><span style:width="{(place.position / place.length) * 100}%"></span></span>{/if}{howFar(place)}
	</span>
{:else if state === 'finished'}
	<svg viewBox="0 0 24 24" width="14" height="14" role="img" aria-label="Finished" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
{/if}

<style>
	.far { flex: none; display: inline-flex; align-items: center; gap: 0.45rem; font-size: 0.72rem; font-weight: 400; color: var(--mp-text-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
	.line { width: 2.6rem; height: 3px; border-radius: 9px; background: var(--mp-border-strong); overflow: hidden; }
	.line span { display: block; height: 100%; background: var(--mp-accent-secondary); }
	svg { flex: none; align-self: center; color: var(--mp-green); }
</style>
