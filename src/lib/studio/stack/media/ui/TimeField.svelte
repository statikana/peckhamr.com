<script lang="ts">
	/** A moment, typed as seconds or as 1:02:03.4, or taken from where it's playing. */
	import { clock, seconds } from '../time.ts';

	let { label, value, set, here }: { label: string; value: number; set: (t: number) => void; here: () => number } = $props();
	let wrong = $state(false);
	function typed(e: Event & { currentTarget: HTMLInputElement }) {
		const t = seconds(e.currentTarget.value);
		wrong = t === null;
		if (t !== null) (set(t), (e.currentTarget.value = clock(t, 2)));
	}
</script>

<div class="time">
	<label><span class="s-label">{label}</span><input type="text" autocomplete="off" value={clock(value, 2)} aria-invalid={wrong} onfocus={(e) => e.currentTarget.select()} onchange={typed} /></label>
	<button type="button" class="s-chip" onclick={() => ((wrong = false), set(Math.round(here() * 100) / 100))}>Here</button>
</div>
{#if wrong}<p class="s-problem">Write it like 12.5 or 1:02:03</p>{/if}

<style>
	.time { display: flex; align-items: center; gap: 0.5rem; }
	label { display: flex; flex: 1; align-items: center; gap: 0.6rem; min-width: 0; }
	span { width: 2.4rem; }
	input { flex: 1; width: 0; min-width: 0; height: 44px; box-sizing: border-box; padding: 0 0.7rem; border: 0; border-radius: 12px; background: var(--mp-bg-subtle); color: inherit; font: 1rem var(--ui-font); font-variant-numeric: tabular-nums; }
	input[aria-invalid='true'] { outline: 2px solid var(--mp-orange); }
</style>
