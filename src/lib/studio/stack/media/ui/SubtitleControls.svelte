<script lang="ts">
	/** Where they come from: a file, or what's said. They can be put right here before they're drawn. */
	import type { Part } from '../../ui/parts.ts';
	import { readCues, toSrt } from '../cues.ts';
	import type { MediaWork } from '../work.svelte.ts';
	import Doing from './Doing.svelte';
	import { Listening } from './heard.svelte.ts';

	let { part }: { part: Part<MediaWork> } = $props();
	const { work } = $derived(part);
	const it = $derived(new Listening(part.work, () => part.work.editor.at));
	const srt = $derived(part.step.values.srt as string);
	let input = $state<HTMLInputElement>();
	$effect(() => () => it.stop());

	async function open(file?: File) {
		if (!file) return;
		const cues = file.size > 2e6 ? [] : readCues(await file.text());
		if (!cues.length) return void (it.said = `There are no subtitles in ${file.name}. SRT and VTT work`);
		it.said = '';
		part.set({ srt: toSrt(cues), from: 'file' });
	}
	async function hear(onRig: boolean) {
		const { set } = part;
		const words = await it.go(onRig);
		if (words?.cues.length) set({ srt: toSrt(words.cues), from: 'said' });
	}
</script>

<input type="file" hidden accept=".srt,.vtt,text/vtt,application/x-subrip" bind:this={input} onchange={(e) => (void open(e.currentTarget.files?.[0]), (e.currentTarget.value = ''))} />
{#if it.going}<Doing going={it.going} stop={it.stop} />
{:else}
	<div class="s-row">
		<button type="button" class="s-chip" onclick={() => input?.click()}>Open an SRT or VTT</button>
		<button type="button" class="s-chip" onclick={() => hear(it.rig)}>From what’s said</button>
	</div>
{/if}
{#if it.said}<p class="s-note" role="status">{it.said}</p>{/if}
{#if srt}
	<textarea rows="7" aria-label="The subtitles, as SRT" spellcheck="true" value={srt} onchange={(e) => part.set({ srt: e.currentTarget.value, from: 'file' })}></textarea>
{/if}

<style>
	textarea { box-sizing: border-box; width: 100%; padding: 0.7rem 0.8rem; border: 0; border-radius: 12px; background: var(--mp-bg-subtle); color: inherit; font: 1rem/1.4 var(--ui-font); resize: vertical; }
</style>
