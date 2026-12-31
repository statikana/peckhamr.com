<script lang="ts">
	/** What only the rig can write, and that the other limits come from the file. */
	import { MEDIA_FORMATS, type MediaTo } from '../formats.ts';
	import type { Part } from '../../ui/parts.ts';
	import type { MediaWork } from '../work.svelte.ts';

	let { part }: { part: Part<MediaWork> } = $props();
	const { work } = $derived(part);
	const to = $derived(part.step.values.to as MediaTo);
	const CODECS = [['h264', 'H.264'], ['h265', 'H.265']] as const;
</script>

{#if work.rig && MEDIA_FORMATS[to].picture && ['mp4', 'mov', 'mkv'].includes(to)}
	<div class="s-row" role="radiogroup" aria-label="How the picture is written">
		{#each CODECS as [codec, name] (codec)}<button type="button" class="s-chip" role="radio" aria-checked={part.step.values.codec === codec} onclick={() => part.set({ codec })}>{name}</button>{/each}
	</div>
	{#if part.step.values.codec === 'h265'}<p class="s-note">H.265 is smaller, but not everything plays it.{work.where === 'here' ? ' This browser can’t write it, so it gets H.264 here.' : ''}</p>{/if}
{/if}
{#if to === 'gif'}<p class="s-note">A GIF has 256 colors and no sound, and gets large quickly. An MP4 is mostly a tenth of it.</p>{/if}
