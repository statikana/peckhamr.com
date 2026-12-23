<script lang="ts">
	/** Enlarged card beside the one under the mouse. */
	import CardFace from '../table/CardFace.svelte';
	import type { ScryfallCard } from '../types.ts';

	let { card, el }: { card: ScryfallCard; el: HTMLElement } = $props();

	const W = 290;
	let ready = $state(false);
	$effect(() => {
		void card;
		ready = false;
		const timer = setTimeout(() => (ready = true), 280);
		return () => clearTimeout(timer);
	});
	const place = $derived.by(() => {
		void ready;
		const r = el.getBoundingClientRect();
		const left = r.right + 14 + W < window.innerWidth - 8 ? r.right + 14 : r.left - W - 14;
		const tall = W * 1.4;
		return { left: Math.max(8, left), top: Math.max(8, Math.min(window.innerHeight - tall - 8, r.top + r.height / 2 - tall / 2)) };
	});
</script>

<svelte:window onscroll={() => (ready = false)} />

{#if ready}
	<div style:left="{place.left}px" style:top="{place.top}px" style:width="{W}px" aria-hidden="true"><CardFace {card} /></div>
{/if}

<style>
	div {
		position: fixed;
		z-index: 120;
		pointer-events: none;
		filter: drop-shadow(0 18px 34px rgba(6, 2, 14, 0.7));
	}
</style>
