<script lang="ts">
	let { value = $bindable(0), min = 0, max = null }: { value?: number; min?: number; max?: number | null } = $props();

	const cap = $derived(max ?? 9999);
	const set = (n: number) => (value = Math.max(min, Math.min(cap, Math.trunc(Number.isFinite(n) ? n : min))));
</script>

<div class="step">
	<button type="button" class="t-btn" aria-label="Less" disabled={value <= min} onclick={() => set(value - 1)}>−</button>
	<input type="number" inputmode="numeric" aria-label="Amount" {min} {max} {value} onchange={(e) => set(e.currentTarget.valueAsNumber)} />
	<button type="button" class="t-btn" aria-label="More" disabled={value >= cap} onclick={() => set(value + 1)}>+</button>
	{#if max !== null && max > min + 2}<button type="button" class="t-btn quiet" onclick={() => set(max)}>Max</button>{/if}
</div>

<style>
	.step {
		display: flex;
		gap: 0.4rem;
		align-items: center;
		justify-content: center;
	}
	.step .t-btn {
		min-width: 2.75rem;
		min-height: 2.75rem;
		font-size: 1.05rem;
	}
	input {
		width: 4.2rem;
		min-height: 2.75rem !important;
		text-align: center;
		appearance: textfield;
	}
	input::-webkit-inner-spin-button {
		appearance: none;
	}
</style>
