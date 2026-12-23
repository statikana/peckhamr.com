<script lang="ts">
	/** Searches every card as you type; one press adds it. */
	import CardFace from '../table/CardFace.svelte';
	import Panel from '../table/Panel.svelte';
	import type { MagicDeck, ScryfallCard } from '../types.ts';
	import { copiesInDeck } from './lobbyView.ts';
	import type { MagicClient } from './magicClient.svelte.ts';

	let { m, deck, onClose }: { m: MagicClient; deck: MagicDeck; onClose: () => void } = $props();

	let query = $state('');
	let results = $state.raw<ScryfallCard[]>([]);
	let phase = $state<'idle' | 'searching' | 'done'>('idle');
	let problem = $state('');
	let box = $state<HTMLInputElement | null>(null);

	$effect(() => {
		const q = query.trim();
		if (q.length < 2) {
			phase = 'idle';
			results = [];
			return;
		}
		phase = 'searching';
		let stale = false;
		const timer = setTimeout(async () => {
			const found = await m.searchCards(q);
			if (stale) return;
			results = found.cards;
			problem = found.error;
			phase = 'done';
		}, 350);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	});
	$effect(() => {
		// After the panel has taken focus.
		const timer = setTimeout(() => box?.focus(), 0);
		return () => clearTimeout(timer);
	});
</script>

<Panel title="Add cards" wide overTable={false} {onClose} closeLabel="Done">
	<div class="t-row">
		<input type="search" placeholder="Card name, or t:creature o:draw" aria-label="Search all cards" bind:value={query} bind:this={box} />
		<span class="count">{deck.cardCount} cards in the deck</span>
	</div>
	{#if m.error || problem}<p class="l-warn" role="alert">{m.error || problem}</p>{/if}
	{#if phase === 'done' && !results.length && !problem}<p class="t-note">No cards found for "{query.trim()}".</p>
	{:else if phase === 'searching' && !results.length}<p class="t-note">Searching...</p>
	{:else if phase === 'idle'}<p class="t-note">Start typing to search every Magic card.</p>{/if}
	<div class="grid" class:old={phase === 'searching'}>
		{#each results as card (card.name)}
			{@const have = copiesInDeck(deck, card.name)}
			<div class="hit">
				<CardFace {card} />
				<button type="button" class="t-btn" class:main={!have} disabled={m.busy !== ''} aria-label="Add {card.name}" onclick={() => m.addCard(deck, card)}>
					{have ? `${have} in deck, add` : 'Add'}
				</button>
				{#if card.canBeCommander && !deck.commanders.length}
					<button type="button" class="t-btn" disabled={m.busy !== ''} onclick={() => m.addCard(deck, card, true)}>As commander</button>
				{/if}
			</div>
		{/each}
	</div>
</Panel>

<style>
	input {
		flex: 1 1 16rem;
	}
	.count {
		color: var(--t-body);
		font-size: 0.9rem;
	}
	p {
		margin: 0;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(10.5rem, 1fr));
		gap: 0.9rem;
		min-height: 45dvh;
		align-content: start;
	}
	.old {
		opacity: 0.6;
	}
	.hit {
		display: grid;
		gap: 0.4rem;
		align-content: start;
	}
	@media (max-width: 700px) {
		.grid {
			grid-template-columns: 1fr 1fr;
		}
	}
</style>
