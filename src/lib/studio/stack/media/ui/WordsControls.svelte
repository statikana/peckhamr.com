<script lang="ts">
	/** What's said, as words or as subtitles, to copy, to save, and to put on the video. */
	import { toCosmo } from '../../cosmo.ts';
	import { download } from '../../save.ts';
	import type { Part } from '../../ui/parts.ts';
	import { stem } from '../../ui/words.ts';
	import { mediaById } from '../actions.ts';
	import { toSrt, toVtt } from '../cues.ts';
	import type { MediaWork } from '../work.svelte.ts';
	import Doing from './Doing.svelte';
	import { Listening } from './heard.svelte.ts';

	let { part }: { part: Part<MediaWork> } = $props();
	const { work } = $derived(part);
	const it = $derived(new Listening(part.work, () => part.work.editor.at));
	const AS = { txt: 'Words', srt: 'SRT', vtt: 'VTT' };
	let as = $state<keyof typeof AS>('txt');
	const { words } = $derived(it);
	const text = $derived(!words ? '' : as === 'txt' ? words.text : as === 'srt' ? toSrt(words.cues) : toVtt(words.cues));
	const name = $derived(`${stem(work.item!.name)}.${as}`);
	const blob = () => new Blob([`${text.trimEnd()}\n`], { type: as === 'vtt' ? 'text/vtt' : 'text/plain' });
	$effect(() => () => it.stop());

	const copy = async () => void (it.said = await navigator.clipboard.writeText(text).then(() => 'Copied', () => 'This browser wouldn’t copy it'));
	async function keep() {
		it.said = 'Saving…';
		it.said = await toCosmo(blob(), name, work.cosmo?.folder ?? '', `What’s said in ${work.item!.name}`).then(() => `${name} is in Cosmo`, (err: Error) => err.message);
	}
	const onto = () => void work.editor.add(mediaById.get('subtitles')!, { values: { srt: toSrt(words!.cues), from: 'said' }, at: work.editor.at });
</script>

{#if it.going}<Doing going={it.going} stop={it.stop} />
{:else}
	<div class="s-row">
		{#if it.rig}<button type="button" class="s-chip" onclick={() => it.go(true)}>{words ? 'Again on the rig' : 'Listen on the rig'}</button>{/if}
		<button type="button" class="s-chip" onclick={() => it.go(false)}>{words ? 'Again here' : it.rig ? 'Listen here' : 'Listen to it'}</button>
	</div>
	{#if !words}<p class="s-note">{it.rig ? 'Here it’s a small one that only knows English. The rig’s is better.' : 'It only knows English, and gets names wrong. The first time it’s 70 MB to load.'}</p>{/if}
{/if}
{#if words?.text}
	<div class="s-row" role="radiogroup" aria-label="As">
		{#each Object.entries(AS) as [to, label] (to)}<button type="button" class="s-chip" role="radio" aria-checked={as === to} onclick={() => (as = to as typeof as)}>{label}</button>{/each}
	</div>
	<textarea readonly rows="8" aria-label="What’s said" value={text}></textarea>
	<div class="s-row">
		<button type="button" class="s-chip" onclick={copy}>Copy</button>
		<button type="button" class="s-chip" onclick={() => download(blob(), name)}>Save as .{as}</button>
		{#if work.owner}<button type="button" class="s-chip" onclick={keep}>To Cosmo</button>{/if}
		{#if work.item?.known?.video}<button type="button" class="s-chip" onclick={onto}>Put it on the video</button>{/if}
	</div>
{/if}
{#if it.said}<p class="s-note" role="status">{it.said}</p>{/if}

<style>
	textarea { box-sizing: border-box; width: 100%; padding: 0.7rem 0.8rem; border: 0; border-radius: 12px; background: var(--mp-bg-subtle); color: inherit; font: 1rem/1.45 var(--ui-font); resize: vertical; }
</style>
