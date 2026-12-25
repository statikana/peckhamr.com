<script lang="ts">
	import { onMount } from 'svelte';
	import { bytes } from './rig/paths';

	/** What a file held before: look at it, or bring it back as a copy next to it. */
	let { id, name, ondone, onclose }: { id: string; name: string; ondone: (message: string) => void; onclose: () => void } = $props();

	interface Version {
		snapshot: string;
		mtime: number;
		size: number;
	}
	const API = '/cosmo/rig/api';
	let box = $state<HTMLDialogElement | null>(null);
	let close = $state<HTMLButtonElement | null>(null);
	let versions = $state.raw<Version[] | null>(null);
	let error = $state('');
	/** The same file over Tailscale, where this opens. */
	let elsewhere = $state('');
	let busy = $state('');

	const url = (v: Version, download = false) => `${API}?op=version&id=${encodeURIComponent(id)}&snapshot=${encodeURIComponent(v.snapshot)}${download ? '&download=1' : ''}`;
	const when = (t: number) => new Date(t).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

	onMount(async () => {
		box?.showModal();
		close?.focus();
		const d = await fetch(`${API}?op=versions&id=${encodeURIComponent(id)}`, { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
		if (d?.ok) return void (versions = d.versions);
		error = d?.error || 'The rig isn’t answering';
		if (d?.needs === 'tailscale') {
			error = 'Earlier versions open over Tailscale, like the rig’s own disks.';
			if (d.tailnet_url) elsewhere = `${d.tailnet_url}/cosmo/#file=${encodeURIComponent(id)}`;
		}
	});

	async function bringBack(v: Version) {
		busy = v.snapshot;
		const d = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'bring_back', id, snapshot: v.snapshot }) }).then((r) => r.json()).catch(() => null);
		busy = '';
		if (!d?.ok) return void (error = d?.error || 'That didn’t work');
		ondone(`"${d.name}" is next to it`);
		box?.close();
	}
</script>

<dialog bind:this={box} {onclose}>
	<h2>Earlier versions of {name}</h2>
	{#if error}
		<p>{error}</p>
		{#if elsewhere}<p><a href={elsewhere}>Open it over Tailscale</a></p>{/if}
	{:else if !versions}
		<p>Looking through the snapshots...</p>
	{:else if !versions.length}
		<p>None. Cosmo is saved every hour, and each change is kept for a day, then one a day for a month. A file that was renamed or moved starts over.</p>
	{:else}
		<ul>
			{#each versions as v (v.snapshot)}
				<li>
					<span><strong>{when(v.mtime)}</strong><small>{bytes(v.size)}</small></span>
					<a class="cv-btn" href={url(v)} target="_blank" rel="noopener">Open</a>
					<button type="button" class="cv-btn" disabled={!!busy} onclick={() => bringBack(v)}>{busy === v.snapshot ? 'Copying...' : 'Bring back'}</button>
				</li>
			{/each}
		</ul>
		<p>Bringing one back puts a copy next to the file. Nothing is replaced.</p>
	{/if}
	<button bind:this={close} type="button" class="cv-btn main" onclick={() => box?.close()}>Close</button>
</dialog>

<style>
	dialog { width: min(29rem, calc(100vw - 2rem)); max-height: min(36rem, calc(100dvh - 2rem)); box-sizing: border-box; padding: 1.3rem; border: 1px solid var(--mp-border); border-radius: var(--r-md); background: var(--mp-bg-elevated); color: var(--mp-text-body); font: 0.86rem/1.5 var(--ui-font); }
	dialog::backdrop { background: rgba(20, 14, 26, 0.45); }
	h2 { margin: 0 0 0.9rem; font: 600 1.05rem var(--ui-font); color: var(--mp-text); overflow-wrap: anywhere; }
	p { margin: 0 0 0.9rem; color: var(--mp-text-muted); }
	a:not(.cv-btn) { color: var(--mp-accent); }
	ul { list-style: none; margin: 0 0 0.9rem; padding: 0; display: grid; gap: 0.6rem; }
	li { display: grid; grid-template-columns: 1fr auto auto; gap: 0.4rem; align-items: center; }
	strong { display: block; font-weight: 600; color: var(--mp-text); }
	small { color: var(--mp-text-muted); font-size: 0.78rem; }
	a.cv-btn { text-decoration: none; }
	.main { display: block; margin-left: auto; }
</style>
