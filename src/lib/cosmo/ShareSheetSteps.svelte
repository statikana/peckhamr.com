<script lang="ts">
	import { publicOrigin } from '../doors';
	import ShortcutSteps from './ShortcutSteps.svelte';
	/** How to send things to an upload link from an iPhone: from its share sheet, or with a Shortcut that records. */
	let { token, closes = false, record = false }: { token: string; /** The link has an end. */ closes?: boolean; record?: boolean } = $props();
	const link = $derived(`${publicOrigin()}/cosmo/api/key?token=${token}`);
</script>

{#snippet details(file: string)}Open its details: Method <b>PUT</b>, Request Body <b>File</b>, File: <b>{file}</b>.{/snippet}

{#if record}
	<ShortcutSteps name="Talk to Cosmo" address={link} title="Record from the Action Button or the lock screen" shared={false}>
		{#snippet steps(address)}
			<li>Add <b>Record Audio</b>, and set it to start immediately and finish on tap.</li>
			<li>Add <b>Format Date</b> (of the <b>Current Date</b>), with the custom format <code>yyyy-MM-dd HH.mm</code>.</li>
			<li>Add <b>Get Contents of URL</b> with this address:{@render address()}</li>
			<li>{@render details('Recorded Audio')}</li>
			<li>Add two headers: <code>Content-Type</code> is <code>application/octet-stream</code>, and <code>X-Filename</code> is the <b>Formatted Date</b>, a space, and <code>Recording.m4a</code>. With that name it gets a better one once its words are there.</li>
			<li>Choose it under Settings, <b>Action Button</b>, Shortcut. Or hold the lock screen, <b>Customize</b>, and put it there.</li>
		{/snippet}
		This way nothing is kept if there’s no connection. The page above does keep it.
	</ShortcutSteps>
{:else}
	<ShortcutSteps name="Cosmo" address={link}>
		{#snippet steps(address)}
			<li>Add <b>Repeat with Each</b> (of the <b>Shortcut Input</b>). Inside it, add <b>Get Contents of URL</b> with this address:{@render address()}</li>
			<li>{@render details('Repeat Item')}</li>
			<li>Add two headers: <code>Content-Type</code> is <code>application/octet-stream</code>, and <code>X-Filename</code> is the <b>Repeat Item</b>'s <b>Name</b>, a dot, and its <b>File Extension</b>.</li>
		{/snippet}
		Then Share, Cosmo sends photos, videos and files here from any app, up to 100 MB each. The Shortcut can only do what this link allows.{#if closes} This link closes by itself: one without an end works better for this.{/if}
	</ShortcutSteps>
{/if}
