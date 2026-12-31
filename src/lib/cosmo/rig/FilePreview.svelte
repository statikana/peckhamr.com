<script lang="ts">
	import FileContent from './FileContent.svelte';
	import FileIcon from './FileIcon.svelte';
	import { kindOf } from './fileTypes';
	import { fullViewHref } from '../fullView';
	import type { Snippet } from 'svelte';
	import { bytes, LOCKED, type RigEntry } from './paths';

	/** A file from Cosmo or from the rig's disks. */
	let {
		entry,
		src,
		where,
		copies,
		onclose,
		onstep,
		at = 0,
		actions
	}: {
		entry: RigEntry;
		src: string;
		/** The folder it's in, as shown. */
		where: string;
		/** What a click on the folder copies. */
		copies: string;
		onclose: () => void;
		onstep: (by: 1 | -1) => void;
		/** Open it here: a PDF at this page, a recording at this second. */
		at?: number;
		actions: Snippet;
	} = $props();

	const kind = $derived(kindOf(entry.name));
	const media = $derived(kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'pdf');
	const readable = $derived(!entry.locked && entry.type !== 'other');
	const full = $derived(fullViewHref({ src, name: entry.name, size: entry.size, at }));

	let copied = $state(false);
	let body = $state<HTMLElement>();

	/** A recording goes on in the new tab, and stops here. */
	function handOver(e: MouseEvent & { currentTarget: HTMLAnchorElement }) {
		const player = body?.querySelector<HTMLMediaElement>('video, audio');
		player?.pause();
		if (player && at) e.currentTarget.href = fullViewHref({ src, name: entry.name, size: entry.size, at: player.currentTime });
	}

	async function copyPath() {
		await navigator.clipboard.writeText(copies).catch(() => {});
		copied = true;
		setTimeout(() => (copied = false), 1500);
	}
</script>

<section class="preview" aria-label="Preview of {entry.name}">
	<header>
		<FileIcon {entry} />
		<h2 title={entry.name}>{entry.name}</h2>
		<button type="button" class="ic" onclick={() => onstep(-1)} aria-label="Previous file" title="Previous (↑)">‹</button>
		<button type="button" class="ic" onclick={() => onstep(1)} aria-label="Next file" title="Next (↓)">›</button>
		{#if readable}<a class="ic" href={full} onclick={handOver} target="_blank" rel="noopener" aria-label="Full screen, in a new tab" title="Full screen, in a new tab">⤢</a>{/if}
		<button type="button" class="ic" onclick={onclose} aria-label="Close preview" title="Close (Esc)">✕</button>
	</header>

	<div class="body" bind:this={body} class:center={media || !!entry.locked}>
		{#if entry.locked}
			<p class="note">{LOCKED[entry.locked]}.</p>
		{:else if entry.type === 'other'}
			<p class="note">This is a device, pipe or socket, not a regular file.</p>
		{:else}
			<FileContent name={entry.name} {src} size={entry.size} {at} />
		{/if}
	</div>

	<footer>
		<dl>
			<dt>Where</dt>
			<dd><button type="button" class="path" onclick={copyPath} title="Copy the full path">{copied ? 'Copied' : where}</button></dd>
			<dt>Size</dt>
			<dd title="{entry.size.toLocaleString()} bytes">{bytes(entry.size)}</dd>
			<dt>Changed</dt>
			<dd>{entry.mtime ? new Date(entry.mtime).toLocaleString() : 'Unknown'}</dd>
			{#if entry.target}<dt>Link to</dt><dd class="wrap">{entry.target}</dd>{/if}
		</dl>
		<div class="acts">{@render actions()}</div>
	</footer>
</section>

<style>
	.preview { display: flex; flex-direction: column; min-height: 0; height: 100%; background: var(--mp-bg-elevated); }
	header { display: flex; align-items: center; gap: 0.5rem; padding: 0.65rem 0.5rem 0.65rem 0.9rem; border-bottom: 1px solid var(--mp-border); }
	h2 { flex: 1; min-width: 0; margin: 0; font: 600 0.9rem var(--ui-font); color: var(--mp-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.ic { flex: none; display: grid; place-items: center; text-decoration: none; width: 2rem; height: 2rem; border: 0; border-radius: 8px; background: none; color: var(--mp-text-muted); font: 1.05rem var(--ui-font); cursor: pointer; }
	.ic:hover { background: var(--mp-bg-subtle); color: var(--mp-text); }
	.body { flex: 1; min-height: 0; overflow: auto; padding: 0.9rem; }
	.body.center { display: grid; place-items: center; }
	.note { margin: 1.5rem auto; max-width: 22rem; text-align: center; font: 0.86rem/1.5 var(--ui-font); color: var(--mp-text-muted); }
	footer { border-top: 1px solid var(--mp-border); padding: 0.75rem 0.9rem calc(0.75rem + env(safe-area-inset-bottom)); }
	dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0.25rem 0.9rem; margin: 0 0 0.75rem; font: 0.78rem var(--ui-font); }
	dt { color: var(--mp-text-muted); }
	dd { margin: 0; color: var(--mp-text-body); min-width: 0; }
	.wrap { overflow-wrap: anywhere; }
	.path { max-width: 100%; border: 0; padding: 0; background: none; font: inherit; color: var(--mp-accent); cursor: pointer; text-align: left; overflow-wrap: anywhere; }
	.acts { display: flex; flex-wrap: wrap; gap: 0.5rem; }
	.acts:empty { display: none; }
</style>
