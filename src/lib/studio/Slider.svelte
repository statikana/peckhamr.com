<script lang="ts">
	import type { Snippet } from 'svelte';
	import InfoTip from './InfoTip.svelte';
	interface Props {
		name: string;
		help: string;
		value: number;
		min: number;
		max: number;
		step?: number;
		/** Where it starts; away from that a reset button shows. */
		base: number;
		unit?: string;
		/** At the end of the label, and beside the slider. */
		note?: Snippet;
		beside?: Snippet;
	}
	let { name, help, value = $bindable(), min, max, step = 1, base, unit = '', note, beside }: Props = $props();
</script>

<label class="field">
	<span class="top">
		<span class="s-label">
			{name} ({value}{unit})<InfoTip text={help} label={name} />
			{#if value !== base}
				<button type="button" class="back" title="Reset {name}" aria-label="Reset {name}" onclick={(e) => (e.preventDefault(), (value = base))}>↺</button>
			{/if}
		</span>
		{@render note?.()}
	</span>
	<span class="line"><input type="range" {min} {max} {step} bind:value />{@render beside?.()}</span>
</label>

<style>
	.top { display: flex; justify-content: space-between; gap: 0.5rem; }
	.line { display: flex; align-items: center; gap: 0.45rem; }
	input { flex: 1; min-width: 0; }
	.back { display: inline-grid; place-items: center; width: 1.15rem; height: 1.15rem; padding: 0; border: 1px solid var(--mp-border); border-radius: 999px; background: var(--mp-bg); color: var(--mp-text-muted); font-size: 0.72rem; line-height: 1; cursor: pointer; }
	.back:hover { border-color: var(--mp-accent); color: var(--mp-accent); }
</style>
