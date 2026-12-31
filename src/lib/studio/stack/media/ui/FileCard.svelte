<script lang="ts">
	/** The first card: the file as it came, and what's odd about it. */
	import Icon from '../../ui/Icon.svelte';
	import Thumb from '../../ui/Thumb.svelte';
	import Wave from '../../ui/Wave.svelte';
	import { bytes, pixels } from '../../ui/words.ts';
	import { mediaById } from '../actions.ts';
	import { MEDIA_FORMATS } from '../formats.ts';
	import { clock } from '../time.ts';
	import type { MediaWork } from '../work.svelte.ts';

	let { work, onother }: { work: MediaWork; onother: () => void } = $props();
	const { editor, item } = $derived(work);
	const known = $derived(item?.known);
	const open = $derived(editor.open === 'file');
	const about = $derived(known ? [clock(known.duration), known.video && pixels(known.video.w, known.video.h), known.video && `${Math.round(known.video.fps * 100) / 100} fps`, bytes(item!.size)] : [item && bytes(item.size), 'Opening…']);
	const NAMES: Record<string, string> = { h264: 'H.264', hevc: 'H.265', av1: 'AV1', vp8: 'VP8', vp9: 'VP9', aac: 'AAC', mp3: 'MP3', opus: 'Opus', vorbis: 'Vorbis', flac: 'FLAC', prores: 'ProRes' };
	const name = (codec: string) => NAMES[codec] ?? codec.replace(/^pcm_.*/, 'PCM').toUpperCase();
	const notes = $derived.by(() => {
		if (!known) return [];
		const { video: v, audio: a } = known;
		return [
			[v && name(v.codec), v?.hdr && 'HDR', v?.deep && '10 bit', a && `${name(a.codec)}, ${a.rate.toLocaleString('en-US')} Hz, ${a.channels === 1 ? 'mono' : a.channels === 2 ? 'stereo' : `${a.channels} channels`}`].filter(Boolean).join(' · '),
			v?.hdr && 'Once its picture is changed, it gets the colors every screen shows, and that takes much longer.',
			a && a.tracks > 1 && `It has ${a.tracks} sound tracks. Only the first is used.`,
			!a && 'There’s no sound in it.',
			v && !Object.hasOwn(MEDIA_FORMATS, known.container) && 'Nothing here can write this kind of file, so it’s saved as MP4.'
		].filter((n): n is string => !!n);
	});
</script>

<article class="card" class:open aria-label="The file">
	<button type="button" class="main" aria-expanded={open} onclick={() => (editor.open = open ? 'result' : 'file')}>
		{#if known?.video}<Thumb picture={work.small[0]} />{:else}<span class="bare"><Icon path={mediaById.get('volume')!.icon} size={24} /></span>{/if}
		<span class="words">
			<b>{item?.name}</b>
			{#if item?.problem}<small class="problem">{item.problem}</small>{:else}<small>{about.filter(Boolean).join(' · ')}</small>{/if}
			{#if known?.audio && !known.video && item?.partly}<Wave shape={item.partly} />{/if}
		</span>
	</button>
	{#if item?.deaf}<p class="s-problem more">Its sound couldn’t be read through, so there’s nothing to see of it, and pauses can’t be found.</p>{/if}
	{#if known?.video && work.player.can === false}<p class="s-note more">This browser can’t play it, so single pictures are shown. A quick look can be played.</p>
	{:else if known && !known.video && work.player.can === false}<p class="s-note more">This browser can’t play it. The result can be played.</p>{/if}
	{#if open || item?.problem}
		<div class="body">
			{#each notes as note (note)}<p class="s-note">{note}</p>{/each}
			<button type="button" class="s-chip" onclick={onother}>Open another file</button>
		</div>
	{/if}
</article>

<style>
	.card { border: 1px solid transparent; border-radius: var(--r-md); background: var(--card); }
	.card.open { border-color: var(--mp-border-strong); }
	.main { display: flex; align-items: center; gap: 0.7rem; width: 100%; min-height: 66px; padding: 0.4rem 0.9rem 0.4rem 32px; border: 0; background: none; text-align: left; cursor: pointer; }
	.words { display: grid; flex: 1; min-width: 0; }
	.bare { display: grid; place-items: center; flex: none; width: 40px; height: 52px; color: var(--mp-text-muted); }
	b { overflow: hidden; font-weight: 600; font-size: 0.95rem; line-height: 1.25; text-overflow: ellipsis; white-space: nowrap; }
	small { color: var(--mp-text-muted); font-size: 0.8rem; font-variant-numeric: tabular-nums; }
	.problem { color: var(--mp-orange); }
	.more { padding: 0 0.9rem 0.7rem; }
	.body { display: grid; justify-items: start; gap: 0.6rem; padding: 0.2rem 0.9rem 0.9rem; }
</style>
