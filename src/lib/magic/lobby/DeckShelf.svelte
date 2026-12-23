<script lang="ts">
	/** Your decks, then the ready-made ones, with one search over both. */
	import type { MagicDeck } from '../types.ts';
	import DeckTile from './DeckTile.svelte';
	import type { MagicClient } from './magicClient.svelte.ts';

	let {
		m,
		selectedId = '',
		strict = false,
		onpick
	}: { m: MagicClient; selectedId?: string; /** Illegal decks can't be picked. */ strict?: boolean; onpick: (deck: MagicDeck) => void } = $props();

	let find = $state('');
	const hit = (d: MagicDeck) =>
		`${d.name} ${d.commanders.map((c) => c.name).join(' ')}`.toLowerCase().includes(find.trim().toLowerCase());
	const mine = $derived(m.decks.filter(hit));
	const starters = $derived(m.starters.filter(hit));
</script>

{#snippet shelf(title: string, decks: MagicDeck[])}
	<section>
		<h2 class="l-title">{title}</h2>
		<div class="grid">
			{#each decks as deck (deck.id)}
				<DeckTile
					{deck}
					selected={deck.id === selectedId}
					disabled={strict && !deck.isLegal}
					note={deck.isLegal ? '' : strict ? "Not Commander legal, so it can't be used in this game" : 'Not Commander legal yet'}
					onpick={() => onpick(deck)}
				/>
			{/each}
		</div>
	</section>
{/snippet}

<input type="search" placeholder="Find a deck or commander" aria-label="Find a deck or commander" bind:value={find} />
{#if mine.length}{@render shelf('Your decks', mine)}{/if}
{#if starters.length}{@render shelf('Ready to play', starters)}{/if}
{#if !mine.length && !starters.length}<p class="t-note">No deck matches "{find}".</p>{/if}

<style>
	input {
		width: min(24rem, 100%);
	}
	section {
		display: grid;
		gap: 0.9rem;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(14.5rem, 1fr));
		gap: 0.9rem;
	}
	@media (max-width: 700px) {
		.grid {
			grid-template-columns: 1fr 1fr;
			gap: 0.6rem;
		}
	}
</style>
