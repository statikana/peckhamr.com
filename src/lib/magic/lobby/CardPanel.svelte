<script lang="ts">
	/** One card of a deck, big enough to read, with what you can do to it. */
	import { cardSupportReport, displayAbilityText } from '../compiler/support.ts';
	import CardFace from '../table/CardFace.svelte';
	import Panel from '../table/Panel.svelte';
	import type { MagicDeck, ScryfallCard } from '../types.ts';
	import type { MagicClient } from './magicClient.svelte.ts';

	let {
		m,
		deck,
		card,
		quantity,
		commander,
		editable,
		onClose
	}: { m: MagicClient; deck: MagicDeck; card: ScryfallCard; quantity: number; commander: boolean; editable: boolean; onClose: () => void } = $props();

	let face = $state(0);
	const faces = $derived(card.faces?.filter((f) => f.imageUrl) ?? []);
	const byHand = $derived(cardSupportReport(card).unsupported);
	const setQuantity = (n: number) => m.updateCard(deck, { cardName: card.name, operation: 'set_qty', quantity: n });

	async function change(operation: 'remove' | 'promote_commander' | 'demote_commander'): Promise<void> {
		if (await m.updateCard(deck, { cardName: card.name, operation, fromCommander: commander })) onClose();
	}
</script>

<Panel title={card.name} overTable={false} {onClose}>
	<div class="big"><CardFace {card} faceIndex={face} /></div>
	{#if faces.length > 1}<button type="button" class="t-btn flip" onclick={() => (face = face ? 0 : 1)}>See the other side</button>{/if}
	{#if byHand.length}
		<div class="l-warn">
			You finish this part yourself in a game:
			{#each byHand as u}<p>{displayAbilityText(u.text, u.face) || 'The whole card'}</p>{/each}
		</div>
	{/if}
	{#if editable}
		<div class="t-row edit">
			{#if commander}
				<button type="button" class="t-btn" disabled={m.busy !== ''} onclick={() => change('demote_commander')}>Move out of command zone</button>
			{:else}
				<div class="step">
					<button type="button" class="t-btn" aria-label="One less" disabled={m.busy !== '' || quantity <= 1} onclick={() => setQuantity(quantity - 1)}>−</button>
					<b aria-live="polite">{quantity}</b>
					<button type="button" class="t-btn" aria-label="One more" disabled={m.busy !== '' || quantity >= 99} onclick={() => setQuantity(quantity + 1)}>+</button>
				</div>
				{#if card.canBeCommander}
					<button type="button" class="t-btn" disabled={m.busy !== ''} onclick={() => change('promote_commander')}>Make commander</button>
				{/if}
			{/if}
			<button type="button" class="t-btn danger" disabled={m.busy !== ''} onclick={() => change('remove')}>Remove</button>
		</div>
	{/if}
</Panel>

<style>
	.big {
		flex-shrink: 0;
		width: min(17.5rem, 68vw, 46dvh);
		margin: 0 auto;
	}
	.flip {
		align-self: center;
	}
	p {
		margin: 0.4rem 0 0;
		color: var(--t-body);
	}
	.edit {
		justify-content: center;
	}
	.step {
		display: flex;
		align-items: center;
		gap: 0.3rem;
	}
	.step .t-btn {
		min-width: 2.75rem;
		min-height: 2.75rem;
		font-size: 1.1rem;
	}
	.step b {
		min-width: 2.2rem;
		font-size: 1.15rem;
		text-align: center;
	}
</style>
