<script lang="ts">
	/** The player's hand. Drag a card up to play it, or click it. */
	import CardFace from './CardFace.svelte';
	import { fanHand } from './layout.ts';
	import type { TableController } from './tableController.svelte.ts';

	let { t }: { t: TableController } = $props();

	let width = $state(0);
	let viewportH = $state(900);
	let viewportW = $state(1400);
	let hoverId = $state<string | null>(null);

	const cardW = $derived(viewportW < 700 ? Math.min(92, viewportW * 0.23) : viewportH < 520 ? 82 : Math.min(148, viewportH * 0.165));
	const slots = $derived(fanHand(t.hand.length, width, cardW, viewportW < 700 && t.hand.length > 6));
	const zoom = $derived(viewportH < 520 ? 1.9 : viewportW < 700 ? 2 : Math.min(1.75, 250 / cardW));
	const upId = $derived(t.drag ? null : (t.raisedId ?? hoverId));
	const upIndex = $derived(t.hand.findIndex((c) => c.instanceId === upId));

	/** Keeps an enlarged card on screen at the ends of the hand. */
	function keepIn(x: number): number {
		const edge = Math.max(0, width / 2 - (cardW * zoom) / 2);
		return Math.max(-edge, Math.min(edge, x));
	}
	function isTouch(type: string): boolean {
		return type !== 'mouse';
	}
</script>

<svelte:window bind:innerHeight={viewportH} bind:innerWidth={viewportW} />

<div class="hand" data-hand-zone data-game-id="{t.me.playerId}:hand" bind:clientWidth={width} style:--cw="{cardW}px" role="group" aria-label="Your hand, {t.hand.length} cards">
	{#each t.hand as c, i (c.instanceId)}
		{@const id = c.instanceId}
		{@const slot = slots[i]}
		{@const up = upId === id}
		{@const playable = t.canPlay(c, 'hand')}
		{@const glow = t.pickIds ? t.glow(id) : null}
		{@const nudge = upIndex >= 0 && !up ? (i < upIndex ? -1 : 1) * cardW * 0.3 * Math.max(0, 1 - (Math.abs(i - upIndex) - 1) * 0.5) : 0}
		<button
			type="button"
			class="card {glow ?? ''}"
			class:playable
			class:dull={!playable && !glow && t.hasPriority && !t.prompt}
			class:up
			class:gone={t.leavingId === id || (t.drag?.inst.instanceId === id && t.drag.kind === 'card')}
			style:z-index={up ? 50 : i + 1}
			style:transform={up
				? `translate(calc(-50% + ${keepIn(slot?.x ?? 0)}px), ${viewportW < 700 ? -92 : -14}px) scale(${zoom})`
				: `translate(calc(-50% + ${(slot?.x ?? 0) + nudge}px), ${(slot?.y ?? 0) + (glow === 'chosen' ? -26 : playable ? -7 : 0)}px) rotate(${slot?.angle ?? 0}deg)`}
			data-game-id={id}
			aria-label="{c.card.name}{playable ? ', playable' : ''}{t.isHeld(c) ? ', holding for it' : ''}{glow === 'chosen' ? ', chosen' : ''}"
			onpointerdown={(e) => {
				if (up && (e.target as HTMLElement).closest('.hold')) {
					void t.toggleHold(c);
					return;
				}
				t.press(e, {
					inst: c,
					fromZone: 'hand',
					card: c.card,
					drag: t.canPlay(c, 'hand') ? 'card' : null,
					onClick: (type) => {
						if (t.pickIds) t.togglePick(id);
						else if (isTouch(type)) t.raise(c, 'hand');
						else t.play(c, 'hand');
					}
				});
			}}
			onclick={(e) => {
				if (e.detail === 0) t.pickIds ? t.togglePick(id) : t.play(c, 'hand');
			}}
			onpointerenter={(e) => {
				if (e.pointerType !== 'mouse' || t.drag) return;
				hoverId = id;
				if (t.canPlay(c, 'hand')) t.previewCost(c);
			}}
			onpointerleave={() => {
				if (hoverId === id) hoverId = null;
				if (!t.drag && !t.raisedId && !t.panelOpen) t.tapPreview = null;
			}}
			onfocus={(e) => {
				if (e.currentTarget.matches(':focus-visible')) hoverId = id;
			}}
			onblur={() => {
				if (hoverId === id) hoverId = null;
			}}
			oncontextmenu={(e) => {
				e.preventDefault();
				t.inspect(c.card, c);
			}}
		>
			<CardFace card={c.card} />
			{#if t.isHeld(c) || (up && t.holdable.has(id))}
				<!-- The keyboard and screen readers get the same switch in the card's details. -->
				<span class="hold" class:on={t.isHeld(c)} aria-hidden="true">{t.isHeld(c) ? (up ? 'Holding for this card' : 'Holding') : 'Hold for this card'}</span>
			{/if}
		</button>
	{/each}
	{#if t.hand.length === 0}<p>No cards in hand</p>{/if}
</div>

<style>
	.hand {
		position: relative;
		flex: 1;
		min-width: 0;
		height: 100%;
	}
	.card {
		position: absolute;
		left: 50%;
		top: 12px;
		width: var(--cw);
		padding: 0;
		border: 0;
		border-radius: 7px;
		background: none;
		transform-origin: 50% 100%;
		box-shadow: 0 4px 16px -4px rgba(6, 2, 14, 0.75);
		cursor: grab;
		touch-action: none;
		-webkit-touch-callout: none;
		user-select: none;
		transition: transform 0.2s cubic-bezier(0.2, 0.8, 0.3, 1), filter 0.2s, opacity 0.15s;
	}
	.card.up {
		transform-origin: 50% calc(100% - 40px);
		box-shadow: 0 14px 40px -6px rgba(6, 2, 14, 0.9);
		transition-duration: 0.13s;
	}
	/* The card itself grows upwards out of the pointer's way, so keep the original spot hoverable. */
	.card.up::after {
		content: '';
		position: absolute;
		inset: 0 0 -40px;
	}
	.hold {
		position: absolute;
		top: -0.65rem;
		left: 50%;
		z-index: 3;
		translate: -50% 0;
		padding: 0.16rem 0.5rem;
		border: 1px solid var(--t-violet);
		border-radius: 999px;
		background: var(--t-solid);
		color: var(--t-ink);
		font-size: 0.5rem;
		font-weight: 700;
		line-height: 1.3;
		white-space: nowrap;
		cursor: pointer;
	}
	/* A bigger target than it looks. */
	.hold::before {
		content: '';
		position: absolute;
		inset: -0.35rem;
	}
	.hold.on {
		border-color: transparent;
		background: var(--t-gold);
		color: #2a1c3a;
	}
	.card:not(.up) .hold {
		font-size: 0.68rem;
	}
	.playable {
		box-shadow: 0 0 0 2px var(--t-violet), 0 0 18px rgba(177, 150, 255, 0.6);
	}
	.dull {
		filter: brightness(0.8) saturate(0.85);
	}
	.dull.up {
		filter: none;
	}
	.gone {
		opacity: 0;
	}
	.target {
		box-shadow: 0 0 0 2px var(--t-gold), 0 0 16px var(--t-gold);
		cursor: pointer;
	}
	.chosen {
		box-shadow: 0 0 0 4px var(--t-gold), 0 0 22px var(--t-gold);
		cursor: pointer;
	}
	p {
		margin: 2.4rem 0 0;
		color: var(--t-soft);
		font: 400 1.1rem var(--serif);
		text-align: center;
	}
</style>
