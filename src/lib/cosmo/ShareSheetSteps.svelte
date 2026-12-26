<script lang="ts">
	import { publicOrigin } from '../doors';
	/** How to send things to an upload link from an iPhone's share sheet: a Shortcut, made once. */
	let { token, closes = false }: { token: string; /** The link has an end. */ closes?: boolean } = $props();
	const address = $derived(`${publicOrigin()}/cosmo/api/key?token=${token}`);
	let copied = $state(false);
	async function copy() {
		await navigator.clipboard.writeText(address).then(() => (copied = true), () => {});
		setTimeout(() => (copied = false), 2000);
	}
</script>

<details>
	<summary>Put it in an iPhone's share sheet</summary>
	{#if closes}<p class="first">This link closes by itself. For this, one without an end works better.</p>{/if}
	<ol>
		<li>In the <b>Shortcuts</b> app: <b>+</b>, and call it <b>Cosmo</b>. In its details <b>(i)</b>, turn on <b>Show in Share Sheet</b>.</li>
		<li>Add <b>Repeat with Each</b> (of the <b>Shortcut Input</b>). Inside it, add <b>Get Contents of URL</b> with this address:
			<span class="addr"><code>{address}</code><button type="button" onclick={copy}>{copied ? 'Copied' : 'Copy'}</button></span>
		</li>
		<li>Open its details: Method <b>PUT</b>, Request Body <b>File</b>, File: <b>Repeat Item</b>.</li>
		<li>Add two headers: <code>Content-Type</code> is <code>application/octet-stream</code>, and <code>X-Filename</code> is the <b>Repeat Item</b>'s <b>Name</b>, a dot, and its <b>File Extension</b>.</li>
	</ol>
	<p>Then Share, Cosmo sends photos, videos and files here from any app, up to 100 MB each. The Shortcut can only do what this link allows.</p>
</details>

<style>
	details { margin: 0 0 0.9rem; font-size: 0.82rem; color: var(--mp-text-body); }
	summary { cursor: pointer; color: var(--mp-text); font-weight: 600; }
	ol { margin: 0.7rem 0; padding-left: 1.2rem; display: grid; gap: 0.6rem; }
	b { font-weight: 600; color: var(--mp-text); }
	code { font-size: 0.76rem; overflow-wrap: anywhere; }
	.addr { display: flex; gap: 0.5rem; align-items: center; margin-top: 0.35rem; }
	.addr code { flex: 1; min-width: 0; padding: 0.4rem 0.5rem; border-radius: 8px; background: var(--mp-bg-subtle); }
	button { flex: none; padding: 0.4rem 0.7rem; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background: var(--mp-bg); color: var(--mp-text); font: 0.78rem var(--ui-font); cursor: pointer; }
	p { margin: 0; color: var(--mp-text-muted); }
	.first { margin-top: 0.6rem; }
</style>
