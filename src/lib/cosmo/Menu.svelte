<script lang="ts">
	import type { Snippet } from 'svelte';

	/** A menu at the pointer; on a phone, along the bottom of the screen. */
	let { at, title, onclose, children }: { at: { x: number; y: number }; title: string; onclose: () => void; children: Snippet } = $props();
	let w = $state(0);
	let h = $state(0);
	const left = $derived(Math.max(8, Math.min(at.x, innerWidth - w - 8)));
	const top = $derived(Math.max(8, Math.min(at.y, innerHeight - h - 8)));
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && (e.preventDefault(), onclose())} onblur={onclose} />
<div class="back" role="presentation" onclick={onclose} oncontextmenu={(e) => (e.preventDefault(), onclose())}></div>
<!-- Any choice closes it. The choice runs first: it reads the item this menu is for. -->
<div class="cv-menu" role="menu" tabindex="-1" aria-label={title} style:left="{left}px" style:top="{top}px" bind:offsetWidth={w} bind:offsetHeight={h} onclick={() => queueMicrotask(onclose)} onkeydown={() => {}}>
	<p>{title}</p>
	{@render children()}
</div>

<style>
	.back { position: fixed; inset: 0; z-index: 59; }
	p { display: none; margin: 0; padding: 0.6rem 1rem; font: 600 0.85rem var(--ui-font); color: var(--mp-text-muted); overflow-wrap: anywhere; }
	@media (max-width: 860px) {
		.back { background: rgba(20, 14, 26, 0.4); }
		p { display: block; }
	}
</style>
