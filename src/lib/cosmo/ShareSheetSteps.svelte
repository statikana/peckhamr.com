<script lang="ts">
	import { publicOrigin } from '../doors';
	import ShortcutSteps from './ShortcutSteps.svelte';
	/** How to send things to an upload link from an iPhone's share sheet. */
	let { token, closes = false }: { token: string; /** The link has an end. */ closes?: boolean } = $props();
</script>

<ShortcutSteps name="Cosmo" address={`${publicOrigin()}/cosmo/api/key?token=${token}`}>
	{#snippet steps(address)}
		<li>Add <b>Repeat with Each</b> (of the <b>Shortcut Input</b>). Inside it, add <b>Get Contents of URL</b> with this address:{@render address()}</li>
		<li>Open its details: Method <b>PUT</b>, Request Body <b>File</b>, File: <b>Repeat Item</b>.</li>
		<li>Add two headers: <code>Content-Type</code> is <code>application/octet-stream</code>, and <code>X-Filename</code> is the <b>Repeat Item</b>'s <b>Name</b>, a dot, and its <b>File Extension</b>.</li>
	{/snippet}
	Then Share, Cosmo sends photos, videos and files here from any app, up to 100 MB each. The Shortcut can only do what this link allows.{#if closes} This link closes by itself: one without an end works better for this.{/if}
</ShortcutSteps>
