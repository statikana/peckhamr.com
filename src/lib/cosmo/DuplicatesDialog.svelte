<script lang="ts">
	import { onMount } from 'svelte';
	import type { DriveFile, Twin } from './drive/api';

	/** Files in this folder that are also somewhere else, byte for byte. */
	let { copies, twins, where, ontrash, onkeep, onclose }: {
		copies: DriveFile[];
		twins: Record<string, Twin[]>;
		/** "Studio", or "My Drive" for the top. */
		where: (folderId: string) => string;
		ontrash: (id: string) => Promise<void>;
		onkeep: (id: string) => Promise<void>;
		onclose: () => void;
	} = $props();

	let box = $state<HTMLDialogElement | null>(null);
	let done = $state<HTMLButtonElement | null>(null);
	let busy = $state('');
	onMount(() => {
		box?.showModal();
		done?.focus(); // not on the button that trashes something
	});
	$effect(() => {
		if (!copies.length) box?.close(); // all dealt with
	});
	async function act(id: string, what: (id: string) => Promise<void>) {
		busy = id;
		await what(id).finally(() => (busy = ''));
	}
</script>

<dialog bind:this={box} {onclose}>
	<h2>The same file more than once</h2>
	<ul>
		{#each copies as f (f.id)}
			<li>
				<strong>{f.name}</strong>
				<span>is also {(twins[f.id] ?? []).map((t) => `${where(t.folder_id)}/${t.name}`).join(' and ')}</span>
				<div>
					<button type="button" class="cv-btn" disabled={!!busy} onclick={() => act(f.id, ontrash)}>Trash this one</button>
					<button type="button" class="cv-btn" disabled={!!busy} onclick={() => act(f.id, onkeep)}>Keep them all</button>
				</div>
			</li>
		{/each}
	</ul>
	<button bind:this={done} type="button" class="cv-btn main" onclick={() => box?.close()}>Done</button>
</dialog>

<style>
	dialog { width: min(27rem, calc(100vw - 2rem)); box-sizing: border-box; padding: 1.3rem; border: 1px solid var(--mp-border); border-radius: var(--r-md); background: var(--mp-bg-elevated); color: var(--mp-text-body); font: 0.86rem/1.5 var(--ui-font); }
	dialog::backdrop { background: rgba(20, 14, 26, 0.45); }
	h2 { margin: 0 0 0.9rem; font: 600 1.05rem var(--ui-font); color: var(--mp-text); }
	ul { list-style: none; margin: 0 0 1rem; padding: 0; display: grid; gap: 1rem; }
	li { display: grid; gap: 0.3rem; overflow-wrap: anywhere; }
	strong { color: var(--mp-text); }
	span { color: var(--mp-text-muted); }
	div { display: flex; gap: 0.5rem; margin-top: 0.2rem; }
	.main { margin-left: auto; display: block; }
</style>
