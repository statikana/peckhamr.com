<script lang="ts">
	/** For a lossy format: as small as the file came. */
	import { FORMATS, type Format } from '../formats.ts';
	import type { Part } from './parts.ts';
	import { bytes } from './words.ts';

	let { part }: { part: Part } = $props();
	const size = $derived(part.work.source?.file?.size ?? 0);
</script>

{#if size > 5000 && FORMATS[part.step.values.to as Format].lossy}
	<button type="button" class="s-chip" onclick={() => part.set({ by: 'size', most: Math.floor(size / 1000) })}>No bigger than it came, {bytes(size)}</button>
{/if}
