<script lang="ts">
	import Panel from '../table/Panel.svelte';
	import { countListCards } from './lobbyView.ts';
	import type { MagicClient } from './magicClient.svelte.ts';

	let { m, onClose }: { m: MagicClient; onClose: () => void } = $props();

	let name = $state('');
	let commander = $state('');
	let list = $state('');
	let problem = $state('');
	const count = $derived(countListCards(list));

	async function save(): Promise<void> {
		problem = await m.importDeck(name, commander, list);
		if (!problem) onClose();
	}
</script>

<Panel title="Add a deck" overTable={false} onClose={m.busy === 'import' ? undefined : onClose} closeLabel="Cancel">
	<label class="l-field">
		Card list
		<textarea rows="11" spellcheck="false" placeholder={'1 Sol Ring\n1 Command Tower\n14 Forest'} bind:value={list}></textarea>
	</label>
	<p class="t-note">Paste an export from Moxfield, Archidekt or Arena. {count ? `${count} cards so far.` : 'One card per line.'}</p>
	<label class="l-field">Deck name<input type="text" maxlength="64" bind:value={name} /></label>
	<label class="l-field">
		Commander
		<input type="text" placeholder="Leave empty if the list says it" bind:value={commander} />
	</label>
	{#if problem}<p class="l-warn" role="alert">{problem}</p>{/if}
	{#snippet actions()}
		<button type="button" class="t-btn main" disabled={m.busy !== '' || count === 0} onclick={save}>
			{m.busy === 'import' ? 'Looking up cards...' : 'Save deck'}
		</button>
	{/snippet}
</Panel>

<style>
	p {
		margin: 0;
	}
</style>
