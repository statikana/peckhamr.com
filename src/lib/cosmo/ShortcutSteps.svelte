<script lang="ts">
	import type { Snippet } from 'svelte';
	/** How to make a Shortcut on an iPhone, once. For its share sheet, if nothing else is said. */
	let { name, address, title = 'Put it in an iPhone’s share sheet', shared = true, steps, children }: { name: string; address: string; title?: string; shared?: boolean; /** What it does; gets the address with a button to copy it. */ steps: Snippet<[Snippet]>; /** What it's for then. */ children: Snippet } = $props();
	let copied = $state(false);
	async function copy() {
		await navigator.clipboard.writeText(address).then(() => (copied = true), () => {});
		setTimeout(() => (copied = false), 2000);
	}
</script>

{#snippet row()}<span class="addr"><code>{address}</code><button type="button" onclick={copy}>{copied ? 'Copied' : 'Copy'}</button></span>{/snippet}

<details>
	<summary>{title}</summary>
	<ol>
		<li>In the <b>Shortcuts</b> app: <b>+</b>, and call it <b>{name}</b>.{#if shared} In its details <b>(i)</b>, turn on <b>Show in Share Sheet</b>.{/if}</li>
		{@render steps(row)}
	</ol>
	<p>{@render children()}</p>
</details>

<style>
	details { margin: 0 0 0.9rem; font-size: 0.82rem; color: var(--mp-text-body); }
	summary { cursor: pointer; color: var(--mp-text); font-weight: 600; }
	ol { margin: 0.7rem 0; padding-left: 1.2rem; display: grid; gap: 0.6rem; }
	details :global(b) { font-weight: 600; color: var(--mp-text); }
	details :global(code) { font-size: 0.76rem; overflow-wrap: anywhere; }
	.addr { display: flex; gap: 0.5rem; align-items: center; margin-top: 0.35rem; }
	.addr code { flex: 1; min-width: 0; padding: 0.4rem 0.5rem; border-radius: 8px; background: var(--mp-bg-subtle); }
	button { flex: none; padding: 0.4rem 0.7rem; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background: var(--mp-bg); color: var(--mp-text); font: 0.78rem var(--ui-font); cursor: pointer; }
	p { margin: 0; color: var(--mp-text-muted); }
</style>
