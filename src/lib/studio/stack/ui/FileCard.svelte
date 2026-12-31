<script lang="ts">
	/** The first card: the file as it came. */
	import type { Work } from '../work.svelte.ts';
	import Thumb from './Thumb.svelte';
	import { convertOnRig } from '../../rigConvert.ts';
	import { bytes, pixels, stem } from './words.ts';

	let { work, onother }: { work: Work; onother: () => void } = $props();
	const { editor, engine } = $derived(work);
	const open = $derived(editor.open === 'file');
	const info = $derived(engine.info);
	const small = $derived(engine.small.get(work.source?.id ?? ''));

	/** The rig opens what no browser does, like most TIFFs. */
	let rig = $state('');
	async function byRig() {
		const { file, name } = work.source!;
		rig = 'Sending it';
		try {
			const made = await convertOnRig({ file: new File([file!], name), kind: 'photo', settings: { media_type: 'photo', format: 'png' }, cosmoId: '', say: (_, what) => (rig = what), onid: () => {} });
			work.swap(new File([await (await fetch(made.url)).blob()], `${stem(name)}.png`, { type: 'image/png' }));
			rig = '';
		} catch (err) {
			rig = (err as Error).message;
		}
	}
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
	{#if engine.problem && work.rig && work.source?.file}<div class="more s-row"><button type="button" class="s-chip" onclick={byRig}>Let the rig open it</button><span class="s-note" role="status">{rig}</span></div>{/if}
	{#if open}
		<div class="body">
			{#if info?.from}<p class="s-note">Nothing here can write {info.from}, so without a Convert it’s saved as {info.own.to === 'jpg' ? 'JPEG' : 'PNG'}.</p>{/if}
			{#if info?.hidden.length}<p class="s-note">The file also says {new Intl.ListFormat('en').format(info.hidden)}. Once something is changed here, that’s gone.</p>{/if}
			{#if work.pdf}
				{#if work.pdf.pages > 1}<label class="range"><span class="s-label">Pages, of {work.pdf.pages}</span><input type="text" inputmode="numeric" autocomplete="off" placeholder="All, or 1-3, 7" value={work.pdf.range} onchange={(e) => work.setPdf({ range: e.currentTarget.value })} /></label>{/if}
				<div class="s-row" role="radiogroup" aria-label="How sharp">
					{#each [120, 150, 200, 300] as dpi (dpi)}<button type="button" class="s-chip" role="radio" aria-checked={work.pdf.dpi === dpi} onclick={() => work.setPdf({ dpi })}>{dpi} dpi</button>{/each}
				</div>
				<p class="s-note">Pages become pictures here, so their text can’t be selected afterwards.</p>
			{/if}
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
	.range { display: grid; gap: 0.35rem; }
	.range input { height: 44px; box-sizing: border-box; padding: 0 0.7rem; border: 0; border-radius: 12px; background: var(--mp-bg-subtle); color: inherit; font: 1rem var(--ui-font); }
	.more { padding: 0 0.9rem 0.7rem; }
	.body { display: grid; justify-items: start; gap: 0.7rem; padding: 0.2rem 0.9rem 0.9rem; }
</style>
