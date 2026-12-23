<script lang="ts">
	/** One deck: what's in it, how it's doing, and changing it. */
	import { cardSupportReport } from '../compiler/support.ts';
	import ManaSymbol from '../ManaSymbol.svelte';
	import { matchesScryfallQuery } from '../search.ts';
	import CardFace from '../table/CardFace.svelte';
	import { plain, shortName } from '../table/text.ts';
	import { cardTint } from '../table/tint.ts';
	import type { MagicDeck, ScryfallCard } from '../types.ts';
	import AddCards from './AddCards.svelte';
	import CardPanel from './CardPanel.svelte';
	import HoverCard from './HoverCard.svelte';
	import { cssUrl, deckBlurb, groupCards, manaCurve, type GroupBy } from './lobbyView.ts';
	import type { MagicClient } from './magicClient.svelte.ts';

	let { m, deck }: { m: MagicClient; deck: MagicDeck } = $props();

	let find = $state('');
	let by = $state<GroupBy>('type');
	let onlyByHand = $state(false);
	let adding = $state(false);
	let deleting = $state(false);
	let picked = $state<{ name: string; commander: boolean } | null>(null);
	let hovered = $state.raw<{ card: ScryfallCard; el: HTMLElement } | null>(null);

	const editable = $derived(!deck.isPrecon && deck.userId === m.user?.id);
	const byHand = (card: ScryfallCard) => !cardSupportReport(card).fullySupported;
	const byHandCount = $derived([...deck.commanders, ...deck.cards.map((e) => e.card)].filter(byHand).length);
	const shows = (card: ScryfallCard, n: number) => matchesScryfallQuery(card, find, n) && (!onlyByHand || byHand(card));
	const commanders = $derived(deck.commanders.filter((c) => shows(c, 1)));
	const groups = $derived(groupCards(deck.cards.filter((e) => shows(e.card, e.quantity)), by));
	const curve = $derived(manaCurve(deck));
	const tallest = $derived(Math.max(1, ...curve));
	const blurb = $derived(deckBlurb(deck.description));
	const pickedEntry = $derived.by(() => {
		if (!picked) return null;
		const { name, commander } = picked;
		if (commander) {
			const card = deck.commanders.find((c) => c.name === name);
			return card ? { card, quantity: 1, commander } : null;
		}
		const e = deck.cards.find((x) => x.card.name === name);
		return e ? { card: e.card, quantity: e.quantity, commander } : null;
	});

	const WAYS: Array<[GroupBy, string]> = [
		['type', 'Type'],
		['cost', 'Cost'],
		['colour', 'Colour'],
		['name', 'Name']
	];

	async function play(): Promise<void> {
		// In a waiting room this changes your seat's deck; otherwise the play screen shows it, ready to go.
		if (await m.chooseDeck(deck)) m.tab = 'play';
	}
</script>

{#snippet tile(card: ScryfallCard, quantity: number, commander: boolean)}
	<button
		type="button"
		class="card"
		aria-label="{quantity > 1 ? `${quantity} ` : ''}{card.name}{byHand(card) ? ', partly resolved by hand' : ''}"
		onclick={() => {
			hovered = null;
			picked = { name: card.name, commander };
		}}
		onpointermove={(e) => {
			// Browsers also report a "move" when the page scrolls under a still mouse.
			if (e.pointerType === 'mouse' && (e.movementX || e.movementY) && hovered?.card !== card) hovered = { card, el: e.currentTarget };
		}}
		onpointerleave={() => (hovered = null)}
	>
		<CardFace {card} />
		{#if quantity > 1}<span class="qty">×{quantity}</span>{/if}
		{#if byHand(card)}<span class="hand">By hand</span>{/if}
	</button>
{/snippet}

<div class="page">
	<section class="hero">
		<div class="art" style:background-image="{cssUrl(deck.commanders[0]?.artCropUrl)}, {cardTint(deck.colorIdentity)}"></div>
		<div class="shade"></div>
		<button type="button" class="t-btn on-art back" onclick={() => (m.openDeck = null)}>All decks</button>
		<div class="words">
			<h1>{deck.name}</h1>
			<div class="t-row">
				<span>{deck.commanders.map((c) => shortName(c.name)).join(' and ') || 'No commander yet'}</span>
				<span class="mana">{#each deck.colorIdentity.length ? deck.colorIdentity : ['C'] as c}<ManaSymbol symbol={c} size={18} />{/each}</span>
			</div>
			{#if blurb}<p>{blurb}</p>{/if}
		</div>
		<div class="curve" role="img" aria-label="Spells by cost: {curve.map((n, i) => `${n} at ${i}${i === 7 ? ' or more' : ''}`).join(', ')}">
			{#each curve as n, i}
				<div class="col">
					<small>{n || ''}</small>
					<i style:height="{(n / tallest) * 100}%"></i>
					<small>{i === 7 ? '7+' : i}</small>
				</div>
			{/each}
		</div>
	</section>

	<div class="t-row actions">
		<button type="button" class="t-btn main" disabled={m.busy !== ''} onclick={play}>{m.lobby?.status === 'waiting' ? 'Use in this game' : 'Play this deck'}</button>
		{#if editable}
			<button type="button" class="t-btn" onclick={() => (adding = true)}>Add cards</button>
		{:else}
			<button type="button" class="t-btn" disabled={m.busy !== ''} onclick={() => m.copyStarter(deck)}>{m.busy === 'copy' ? 'Copying...' : 'Copy to edit'}</button>
		{/if}
		<span class="count">{deck.cardCount} cards</span>
		<span class="t-chip" class:good={deck.isLegal} class:gold={!deck.isLegal}>{deck.isLegal ? 'Commander legal' : 'Not legal yet'}</span>
		{#if editable}
			<span class="end t-row">
				{#if deleting}
					<span>Delete this deck for good?</span>
					<button type="button" class="t-btn danger" disabled={m.busy !== ''} onclick={() => m.deleteDeck(deck)}>Delete</button>
					<button type="button" class="t-btn" onclick={() => (deleting = false)}>Keep</button>
				{:else}
					<button type="button" class="t-btn quiet" onclick={() => (deleting = true)}>Delete</button>
				{/if}
			</span>
		{/if}
	</div>

	{#if deck.validationErrors.length}
		<ul class="l-warn">
			{#each deck.validationErrors as problem}<li>{plain(problem)}</li>{/each}
		</ul>
	{/if}

	<div class="t-row tools">
		<input type="search" placeholder="Find in this deck" aria-label="Find in this deck" title="Names, or Scryfall terms like t:creature, o:draw, mv<=3" bind:value={find} />
		<div class="ways" role="group" aria-label="Group cards by">
			{#each WAYS as [key, label]}<button type="button" class:on={by === key} aria-pressed={by === key} onclick={() => (by = key)}>{label}</button>{/each}
		</div>
		{#if byHandCount}
			<button type="button" class="t-btn" class:picked={onlyByHand} aria-pressed={onlyByHand} onclick={() => (onlyByHand = !onlyByHand)}>
				{byHandCount} partly by hand
			</button>
		{/if}
	</div>
	{#if onlyByHand}<p class="t-note">The game can't do everything on these cards by itself, so it will ask you to finish the rest. Open a card to see which part.</p>{/if}

	{#if commanders.length}
		<section class="group">
			<h2 class="l-title">{commanders.length > 1 ? 'Commanders' : 'Commander'}</h2>
			<div class="grid">{#each commanders as c (c.name)}{@render tile(c, 1, true)}{/each}</div>
		</section>
	{/if}
	{#each groups as g (g.name)}
		<section class="group">
			<h2 class="l-title">{g.name} <span>{g.count}</span></h2>
			<div class="grid">{#each g.entries as e (e.card.name)}{@render tile(e.card, e.quantity, false)}{/each}</div>
		</section>
	{/each}
	{#if !commanders.length && !groups.length}<p class="t-note">No cards match.</p>{/if}
</div>

{#if hovered}<HoverCard card={hovered.card} el={hovered.el} />{/if}
{#if pickedEntry}
	<CardPanel {m} {deck} {editable} card={pickedEntry.card} quantity={pickedEntry.quantity} commander={pickedEntry.commander} onClose={() => (picked = null)} />
{/if}
{#if adding}<AddCards {m} {deck} onClose={() => (adding = false)} />{/if}

<style>
	.page {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 1.1rem;
		align-content: start;
	}
	.hero {
		position: relative;
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 2rem;
		min-height: 19rem;
		padding: 4.5rem 1.6rem 1.4rem;
		border: 1px solid var(--t-line);
		border-radius: 28px;
		overflow: hidden;
		color: #fff;
	}
	.art,
	.shade {
		position: absolute;
		inset: 0;
	}
	.art {
		background-position: center 22%;
		background-size: cover;
	}
	.shade {
		background: linear-gradient(rgba(20, 10, 30, 0.12), rgba(20, 10, 30, 0.88));
	}
	.on-art {
		position: absolute;
		top: 1rem;
		left: 1rem;
		background: rgba(28, 16, 40, 0.72) !important;
		border-color: rgba(255, 255, 255, 0.28) !important;
		color: #fff !important;
	}
	.words {
		position: relative;
		max-width: 40rem;
	}
	h1 {
		margin: 0 0 0.4rem;
		font: 400 clamp(1.9rem, 1.3rem + 2.2vw, 3rem) / 1.04 var(--serif);
		letter-spacing: -0.02em;
		text-wrap: balance;
	}
	.words p {
		margin: 0.5rem 0 0;
		font-size: 0.92rem;
		line-height: 1.45;
		opacity: 0.92;
	}
	.mana {
		display: flex;
		gap: 3px;
	}
	.curve {
		position: relative;
		flex-shrink: 0;
		display: flex;
		gap: 0.35rem;
		height: 7.5rem;
	}
	.col {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: flex-end;
		width: 1.45rem;
		font-size: 0.8rem;
		line-height: 1.3;
	}
	.col i {
		flex: 0 1 auto;
		width: 100%;
		min-height: 2px;
		border-radius: 5px;
		background: var(--t-grad);
	}
	.count {
		margin-left: 0.4rem;
		color: var(--t-body);
	}
	.end {
		margin-left: auto;
		font-size: 0.9rem;
	}
	ul {
		margin: 0;
		padding-left: 1.9rem !important;
	}
	.tools input {
		flex: 0 1 19rem;
		min-width: 10rem;
	}
	.ways {
		display: flex;
		padding: 0.15rem;
		border: 1px solid var(--t-line);
		border-radius: 999px;
		background: var(--t-card);
	}
	.ways button {
		min-height: 2.1rem;
		padding: 0.2rem 0.85rem;
		border: 0;
		border-radius: 999px;
		background: none;
		color: var(--t-body);
		font-size: 0.86rem;
		font-weight: 600;
		cursor: pointer;
	}
	.ways .on {
		background: var(--t-raise);
		color: var(--t-ink);
	}
	.picked {
		border-color: var(--t-gold) !important;
		color: var(--t-gold) !important;
	}
	.group {
		display: grid;
		gap: 0.7rem;
		margin-top: 0.6rem;
	}
	.group h2 span {
		color: var(--t-soft);
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(8.6rem, 1fr));
		gap: 0.7rem;
	}
	.card {
		position: relative;
		padding: 0;
		border: 0;
		border-radius: 8px;
		background: none;
		cursor: pointer;
		transition: transform 0.12s;
		content-visibility: auto;
		contain-intrinsic-size: auto 9rem auto 12.6rem;
	}
	.card:hover {
		transform: translateY(-4px);
	}
	.qty,
	.hand {
		position: absolute;
		z-index: 2;
		border-radius: 999px;
		font-weight: 700;
	}
	.qty {
		top: 12%;
		right: 4%;
		padding: 0.1rem 0.55rem;
		background: #fbf3ff;
		color: #2a2233;
		font-size: 0.92rem;
	}
	.hand {
		bottom: 4%;
		left: 5%;
		padding: 0.1rem 0.5rem;
		background: #2a1c3a;
		color: #ffd48f;
		font-size: 0.7rem;
	}
	@media (max-width: 700px) {
		.hero {
			flex-direction: column;
			align-items: stretch;
			gap: 1rem;
			min-height: 0;
			padding: 6rem 1.1rem 1.1rem;
		}
		.curve {
			height: 5.5rem;
		}
		.col {
			flex: 1;
		}
		.tools input {
			flex: 1 1 100%;
		}
		.ways {
			flex: 1;
		}
		.ways button {
			flex: 1;
			min-height: 2.5rem;
			padding: 0.2rem 0.5rem;
		}
		.grid {
			grid-template-columns: repeat(3, minmax(0, 1fr));
			gap: 0.5rem;
		}
	}
</style>
