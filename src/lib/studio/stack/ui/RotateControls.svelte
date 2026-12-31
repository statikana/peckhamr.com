<script lang="ts">
	/** Turns the level on: see Level.svelte. */
	import type { Part } from './parts.ts';

	let { part }: { part: Part } = $props();
</script>

<button type="button" class="s-chip wide" aria-pressed={!!part.mine.level} onclick={() => (part.mine.level = !part.mine.level)}>
	{part.mine.level ? 'Draw along something that should be level' : 'Straighten: draw a level on the picture'}
</button>
