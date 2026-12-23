<script lang="ts">
	import DeckPage from './DeckPage.svelte';
	import DeckShelf from './DeckShelf.svelte';
	import ImportPanel from './ImportPanel.svelte';
	import type { MagicClient } from './magicClient.svelte.ts';

	let { m }: { m: MagicClient } = $props();
	let importing = $state(false);
</script>

{#if m.openDeck}
	{#key m.openDeck.id}<DeckPage {m} deck={m.openDeck} />{/key}
{:else}
	<div class="page">
		<div class="head">
			<h1>Decks</h1>
			<button type="button" class="t-btn main" onclick={() => (importing = true)}>Add a deck</button>
		</div>
		{#if !m.decks.length}
			<p class="t-note">You don't have your own decks yet. Paste a list with "Add a deck", or open a ready-made one and copy it to make it yours.</p>
		{/if}
		<DeckShelf {m} onpick={(deck) => (m.openDeck = deck)} />
	</div>
{/if}
{#if importing}<ImportPanel {m} onClose={() => (importing = false)} />{/if}

<style>
	.page {
		display: grid;
		gap: 1.4rem;
		align-content: start;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
	}
	h1 {
		margin: 0;
		font: 400 clamp(2.1rem, 1.6rem + 1.8vw, 3rem) / 1.05 var(--serif);
		letter-spacing: -0.02em;
	}
</style>
