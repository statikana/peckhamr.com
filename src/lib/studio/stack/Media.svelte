<script lang="ts">
	/** Working on a video or a sound: it plays the way the open step leaves it. How it's laid out: ui/Layout.svelte. */
	import { onDestroy, untrack } from 'svelte';
	import { mediaById } from './media/actions.ts';
	import { clock } from './media/time.ts';
	import { Together } from './media/together.svelte.ts';
	import FileCard from './media/ui/FileCard.svelte';
	import Files from './media/ui/Files.svelte';
	import { MEDIA_PARTS } from './media/ui/parts.ts';
	import Result from './media/ui/Result.svelte';
	import Track from './media/ui/Track.svelte';
	import type { MediaWork } from './media/work.svelte.ts';
	import Cards from './ui/Cards.svelte';
	import Controls from './ui/Controls.svelte';
	import Icon from './ui/Icon.svelte';
	import Layout from './ui/Layout.svelte';
	import Stage from './ui/Stage.svelte';

	let { work, onother }: { work: MediaWork; onother: () => void } = $props();
	const { editor, stage, player } = $derived(work);
	const together = $derived(new Together(work));
	const video = $derived(!!work.item?.known?.video && !!work.flow?.video);
	const Over = $derived(work.step && MEDIA_PARTS[work.step.do]?.over);
	const usual = $derived(work.item?.known?.video ? ['trim', 'crop', 'resize', 'speed', 'encode'] : ['trim', 'volume', 'loudness', 'clean', 'encode']);
	let wide = $state(0);

	$effect(() => {
		const show = work.look();
		if (show) untrack(show);
	});
	$effect(() => work.learn());
	// After a moment, so a number that's being dragged doesn't start it over and over.
	$effect(() => {
		void work.key;
		if (!work.byItself || work.current || work.tooMuch) return;
		const timer = setTimeout(() => untrack(() => void work.make()), 400);
		return () => {
			clearTimeout(timer);
			untrack(() => work.going?.kind === 'made' && work.stop());
		};
	});
	// Close up, there's more to be seen than what was drawn.
	$effect(() => {
		void [stage.view.zoom, stage.view.stageW];
		untrack(() => player.onframe());
	});
	onDestroy(() => (together.stop(), work.close()));

	/** The browser only draws frames of a video that's on the page. */
	const hold = (el: HTMLElement) => {
		el.append(player.el);
		return () => player.el.remove();
	};
	const onkey = (e: KeyboardEvent) => {
		if (e.key !== ' ' || (e.target as HTMLElement).closest('button, [role="slider"], a')) return false;
		player.toggle();
		return true;
	};
</script>

<Layout {editor} {stage} actions={mediaById} {usual} add={(id, at) => work.add(mediaById.get(id)!, at)} {onkey}>
	{#snippet picture()}
		<div class="play" {@attach hold} bind:clientHeight={wide}>
			{#if work.gif}<img class="gif" src={work.gif} alt="The GIF" />
			{:else if video || !work.item?.known}
				<Stage {stage}>
					{#snippet over()}
						{#if Over && work.part}{#key work.part.step.id}<Over part={work.part} />{/key}{/if}
					{/snippet}
				</Stage>
			{:else}<div class="sound"><Track {work} high={Math.max(60, Math.min(220, wide - 60))} /></div>{/if}
		</div>
		<div class="times">
			<button type="button" class="s-icon" aria-label={player.playing ? 'Pause' : 'Play'} disabled={player.can === false || !work.planned} onclick={player.toggle}><Icon name={player.playing ? 'pause' : 'play'} size={24} /></button>
			{#if video}<div class="track"><Track {work} high={36} /></div>{/if}
			<span class="now">{clock(player.time)} / {clock(player.duration)}</span>
		</div>
	{/snippet}
	{#snippet tools()}
		<span class="what">{work.final ? (work.final === work.quick ? 'The first seconds, as they’ll be' : 'The finished file') : ''}</span>
		{#if video}<button type="button" class="s-icon" aria-label="Save this picture" title="Save this picture" onclick={() => work.savePicture()}><Icon name="still" /></button>{/if}
	{/snippet}
	{#snippet cards(ask)}
		{#if work.items.length > 1}<Files {work} busy={!!together.going} />{/if}
		<FileCard {work} {onother} />
		<Cards {editor} actions={mediaById} look={work.card} onadd={ask}>
			{#snippet controls(step)}
				{@const { controls: Own, below } = MEDIA_PARTS[step.do] ?? {}}
				{#if work.part?.step.id === step.id}
					{#if Own && !below}<Own part={work.part} />{/if}
					<Controls action={mediaById.get(step.do)!} values={step.values} set={work.part.set} {stage} />
					{#if Own && below}<Own part={work.part} />{/if}
				{/if}
			{/snippet}
		</Cards>
	{/snippet}
	{#snippet result()}<Result {work} {together} />{/snippet}
</Layout>

<style>
	.play { position: relative; display: flex; flex: 1; flex-direction: column; min-height: 0; }
	.play :global(> .stage) { flex: 1; min-height: 0; }
	/* It has to be there to be drawn from, but the canvas is what's looked at. */
	.play :global(> video) { position: absolute; left: 0; top: 0; width: 2px; height: 2px; opacity: 0.01; pointer-events: none; }
	.gif { flex: 1; min-height: 0; object-fit: contain; }
	.sound { display: grid; flex: 1; align-items: center; padding: 0 1rem; }
	.times { display: flex; align-items: center; gap: 0.5rem; flex: none; padding: 0.2rem 0.9rem 0 0.4rem; }
	.track { flex: 1; min-width: 0; padding: 0 12px; }
	.now { color: var(--mp-text-muted); font-size: 0.82rem; font-variant-numeric: tabular-nums; white-space: nowrap; }
	.what { flex: 1; min-width: 0; overflow: hidden; color: var(--mp-text-muted); font-size: 0.82rem; text-align: center; text-overflow: ellipsis; white-space: nowrap; }
</style>
