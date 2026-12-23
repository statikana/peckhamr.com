<script lang="ts">
	import Panel from '../table/Panel.svelte';
	import DeckShelf from './DeckShelf.svelte';
	import type { MagicClient } from './magicClient.svelte.ts';

	let { m, selectedId, strict = false, onClose }: { m: MagicClient; selectedId: string; strict?: boolean; onClose: () => void } = $props();
</script>

<Panel title="Pick your deck" wide overTable={false} {onClose}>
	<DeckShelf
		{m}
		{selectedId}
		{strict}
		onpick={async (deck) => {
			if (await m.chooseDeck(deck)) onClose();
		}}
	/>
</Panel>
