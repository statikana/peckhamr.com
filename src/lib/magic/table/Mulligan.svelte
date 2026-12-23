<script lang="ts">
	import type { HandSortMode } from '../ui/boardViewModel.ts';
	import CardTile from './CardTile.svelte';
	import type { TableController } from './tableController.svelte.ts';

	let { t }: { t: TableController } = $props();

	const lands = $derived(t.hand.filter((c) => t.isLand(c)).length);
	const taken = $derived(t.me.mulliganCount);
	const toggleSort = () => (t.handSort = (t.handSort === 'cmc' ? 'none' : 'cmc') as HandSortMode);
</script>

<div class="open" role="dialog" aria-label="Opening hand">
	<h2>{taken === 0 ? 'Your opening hand' : 'Your new hand'}</h2>
	<p>
		{lands} {lands === 1 ? 'land' : 'lands'}, {t.hand.length - lands} spells.
		{#if taken > 0}You have taken {taken} {taken === 1 ? 'mulligan' : 'mulligans'}.{/if}
	</p>
	<div class="cards">
		{#each t.hand as c (c.instanceId)}<CardTile {t} card={c.card} inst={c} onpick={() => t.inspect(c.card, c)} />{/each}
	</div>
	<div class="t-row">
		<button type="button" class="t-btn big" disabled={t.busy} onclick={() => t.answer({ kind: 'yesNo', yes: false })}>New hand</button>
		<button type="button" class="t-btn main big" disabled={t.busy} onclick={() => t.answer({ kind: 'yesNo', yes: true })}>Keep these</button>
	</div>
	<button type="button" class="t-btn quiet" onclick={toggleSort}>{t.handSort === 'cmc' ? 'Show as drawn' : 'Sort by cost'}</button>
</div>

<style>
	.open {
		position: absolute;
		inset: 0;
		z-index: 70;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.8rem;
		padding: 1rem;
		overflow-y: auto;
		background: color-mix(in srgb, var(--t-bg) 82%, transparent);
		backdrop-filter: blur(9px);
	}
	h2 {
		margin: 0;
		font: 400 clamp(2rem, 5vw, 3.2rem)/1 var(--serif);
		letter-spacing: -0.02em;
	}
	p {
		margin: 0;
		color: var(--t-body);
	}
	.cards {
		display: grid;
		grid-template-columns: repeat(7, minmax(0, 11rem));
		gap: 0.8rem;
		width: min(82rem, 100%);
		justify-content: center;
		padding: 0.6rem 0;
	}
	.big {
		min-width: 9.5rem;
		min-height: 3.2rem !important;
		font: 400 1.35rem var(--serif) !important;
	}
	@media (max-width: 700px) {
		.cards {
			grid-template-columns: repeat(4, minmax(0, 1fr));
			gap: 0.5rem;
		}
	}
	@media (max-height: 520px) {
		.open {
			gap: 0.4rem;
		}
		h2 {
			font-size: 1.5rem;
		}
		.cards {
			grid-template-columns: repeat(7, minmax(0, 6rem));
			padding: 0;
		}
		.big {
			min-height: 2.6rem !important;
		}
	}
</style>
