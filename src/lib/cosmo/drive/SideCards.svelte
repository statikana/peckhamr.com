<script lang="ts">
	import { bytes } from '../rig/paths';
	import { driveAction, type DeviceInfo, type Storage, type Toast } from './api';
	import type { TextIndex } from './textIndex.svelte';

	let { storage, device, index, toast }: { storage: Storage; device: DeviceInfo; index: TextIndex; toast: Toast } = $props();

	let text = $state('');
	let dirty = $state(false);
	$effect(() => {
		// What other devices push, unless something is being typed here.
		const shared = device.shared_clipboard;
		if (!dirty && typeof shared === 'string') text = shared;
	});
	async function push() {
		try {
			await driveAction({ action: 'clipboard', text, source: 'web_device' });
			dirty = false;
			toast('Sent to your other devices', 'ok');
		} catch (err) {
			toast((err as Error).message, 'err');
		}
	}
	const copy = () => navigator.clipboard.writeText(text).then(() => toast('Copied', 'ok'), () => toast('The browser blocked copying', 'err'));
	const pct = $derived(storage.used_bytes ? Math.max(1, Math.min(100, (storage.used_bytes / (storage.quota_bytes || 1)) * 100)) : 0);
</script>

{#if index.running || index.waiting.length}
	<section>
		<h2>Search inside files</h2>
		{#if index.running}
			<p>{index.label || 'Starting…'}</p>
			<button type="button" onclick={() => (index.stopping = true)} disabled={index.stopping}>{index.stopping ? 'Stopping…' : 'Stop after this file'}</button>
		{:else}
			<p>The text in {index.summary} can't be searched yet. {index.slowHere && !index.fast.length ? 'This browser can read it, at about the speed it plays.' : ''}</p>
			{#if index.slowHere && index.fast.length}
				<label><input type="checkbox" bind:checked={index.withSlow} /> Recordings too (slow)</label>
			{/if}
			<button type="button" onclick={() => index.add(index.batch)}>{index.button}</button>
		{/if}
	</section>
{/if}

<section>
	<h2>Clipboard <span class:online={device.online}>{device.hostname}{device.online ? '' : ' is offline'}</span></h2>
	<textarea rows="3" aria-label="Text shared between your devices" placeholder="Text for your other devices" bind:value={text} oninput={() => (dirty = true)}></textarea>
	<div class="two">
		<button type="button" onclick={push}>Send</button>
		<button type="button" onclick={copy}>Copy</button>
	</div>
</section>

<section class="room">
	<div class="meter"><div style:width="{pct}%"></div></div>
	<p>{bytes(storage.used_bytes)}{storage.quota_bytes ? ` of ${bytes(storage.quota_bytes)}` : ''}</p>
</section>

<style>
	section { display: grid; gap: 0.5rem; padding: 0.8rem; border: 1px solid var(--mp-border); border-radius: var(--r-sm); font: 0.78rem/1.4 var(--ui-font); color: var(--mp-text-muted); }
	.room { padding: 0.2rem 0.5rem; border: 0; gap: 0.3rem; }
	h2 { display: flex; justify-content: space-between; gap: 0.5rem; margin: 0; font: 600 0.8rem var(--ui-font); color: var(--mp-text); }
	h2 span { font-weight: 400; color: var(--mp-text-faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	h2 span.online { color: var(--mp-green); }
	p { margin: 0; overflow-wrap: anywhere; }
	label { display: flex; gap: 0.4rem; align-items: center; }
	textarea { width: 100%; box-sizing: border-box; resize: vertical; padding: 0.5rem 0.6rem; border: 1px solid var(--mp-border-strong); border-radius: 8px; background: var(--mp-bg); color: var(--mp-text); font: 0.8rem/1.4 var(--ui-font); }
	.two { display: flex; gap: 0.5rem; }
	button { justify-self: start; padding: 0.4rem 0.75rem; border: 1px solid var(--mp-border-strong); border-radius: 8px; background: none; color: var(--mp-text); font: 600 0.76rem var(--ui-font); cursor: pointer; }
	button:hover:enabled { border-color: var(--mp-accent); }
	.meter { height: 6px; border-radius: 999px; background: var(--mp-bg-subtle); overflow: hidden; }
	.meter div { height: 100%; background: var(--grad); }
	@media (max-width: 860px) { textarea { font-size: 1rem; } }
</style>
