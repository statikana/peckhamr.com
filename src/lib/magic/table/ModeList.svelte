<script lang="ts">
	/** Pick one or more modes. Reports the running selection; single picks confirm straight away. */
	import ManaText from '../ManaText.svelte';
	import { plain } from './text.ts';

	let {
		labels,
		disabled = [],
		repeat = false,
		max,
		badge,
		picked = $bindable([]),
		onSingle
	}: {
		labels: readonly string[];
		disabled?: readonly number[];
		repeat?: boolean;
		max: number;
		badge?: (i: number) => string | null;
		picked?: number[];
		/** Set when exactly one is wanted. */
		onSingle?: (i: number) => void;
	} = $props();

	function toggle(i: number): void {
		if (onSingle) onSingle(i);
		else if (picked.includes(i)) picked = picked.filter((x) => x !== i);
		else if (picked.length < max) picked = [...picked, i];
	}
	function less(i: number): void {
		const at = picked.lastIndexOf(i);
		picked = picked.filter((_, k) => k !== at);
	}
</script>

{#each labels as label, i (i)}
	{@const count = picked.filter((x) => x === i).length}
	{@const cost = badge?.(i)}
	{#if repeat && !onSingle}
		<div class="t-choice" class:on={count > 0}>
			<span><ManaText text={plain(label)} size={15} /></span>
			<span class="reps">
				<button type="button" class="t-btn" aria-label="Fewer" disabled={count === 0} onclick={() => less(i)}>−</button>
				<b>{count}</b>
				<button type="button" class="t-btn" aria-label="More" disabled={disabled.includes(i) || picked.length >= max} onclick={() => (picked = [...picked, i])}>+</button>
			</span>
		</div>
	{:else}
		<button type="button" class="t-choice" class:on={count > 0} aria-pressed={onSingle ? undefined : count > 0} disabled={disabled.includes(i)} onclick={() => toggle(i)}>
			<span><ManaText text={plain(label)} size={15} />{#if disabled.includes(i)}<small>Not possible right now</small>{/if}</span>
			{#if cost}<span class="cost"><ManaText text={cost} size={15} /></span>{/if}
		</button>
	{/if}
{/each}

<style>
	.reps {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-shrink: 0;
	}
	div.t-choice {
		cursor: default;
	}
	.cost {
		flex-shrink: 0;
	}
</style>
