<script lang="ts">
	/** The first card: the file as it came. */
	import type { Snippet } from 'svelte';
	import type { Work } from '../work.svelte.ts';
	import Thumb from './Thumb.svelte';
	import { bytes, pixels } from './words.ts';

	let { work, onother, children }: { work: Work; onother: () => void; children?: Snippet } = $props();
	const { editor, engine } = $derived(work);
	const open = $derived(editor.open === 'file');
	const info = $derived(engine.info);
	const small = $derived(engine.small.get(work.source?.id ?? ''));
</script>

<article class="card" class:open aria-label="The file">
	<button type="button" class="main" aria-expanded={open} onclick={() => (editor.open = open ? 'result' : 'file')}>
		<Thumb picture={small?.picture} />
		<span class="words">
			<b>{work.source?.name}</b>
			{#if engine.problem}<small class="problem">{engine.problem}</small>
			{:else}<small>{[info && pixels(...(info.was ?? ([info.w, info.h] as const))), work.source?.file && bytes(work.source.file.size)].filter(Boolean).join(' · ') || 'Opening…'}</small>{/if}
		</span>
	</button>
	{#if info?.was}
		<p class="s-note more">That’s {Math.round((info.was[0] * info.was[1]) / 1e6)} megapixels, more than there’s room for here. It’s worked on at {pixels(info.w, info.h)}.</p>
	{/if}
	{#if open}
		<div class="body">
			{#if info?.from}<p class="s-note">Nothing here can write {info.from}, so without a Convert it’s saved as {info.own.to === 'jpg' ? 'JPEG' : 'PNG'}.</p>{/if}
			{@render children?.()}
			<button type="button" class="s-chip" onclick={onother}>Open another file</button>
		</div>
	{/if}
</article>

<style>
	.card { border: 1px solid transparent; border-radius: var(--r-md); background: var(--card); }
	.card.open { border-color: var(--mp-border-strong); }
	.main { display: flex; align-items: center; gap: 0.7rem; width: 100%; min-height: 66px; padding: 0.4rem 0.9rem 0.4rem 32px; border: 0; background: none; text-align: left; cursor: pointer; }
	.words { display: grid; min-width: 0; }
	b { overflow: hidden; font-weight: 600; font-size: 0.95rem; line-height: 1.25; text-overflow: ellipsis; white-space: nowrap; }
	small { color: var(--mp-text-muted); font-size: 0.8rem; font-variant-numeric: tabular-nums; }
	.problem { color: var(--mp-orange); }
	.more { padding: 0 0.9rem 0.7rem; }
	.body { display: grid; justify-items: start; gap: 0.7rem; padding: 0.2rem 0.9rem 0.9rem; }
</style>
