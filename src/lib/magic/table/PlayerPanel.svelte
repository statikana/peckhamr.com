<script lang="ts">
	import Panel from './Panel.svelte';
	import { playerStatuses } from './status.ts';
	import type { TableController } from './tableController.svelte.ts';
	import { personName } from './text.ts';

	let { t }: { t: TableController } = $props();

	const p = $derived(t.gs.players.find((x) => x.playerId === t.playerPanelId)!);
	const chips = $derived(playerStatuses(t.status(p.playerId)));
	const mine = $derived(p.playerId === t.me.playerId);
</script>

<Panel title={mine ? 'You' : personName(p.username)} onClose={() => (t.playerPanelId = null)}>
	<dl>
		<dt>Life</dt><dd>{p.life}</dd>
		<dt>Hand</dt><dd>{p.handCount ?? p.hand.length}</dd>
		<dt>Library</dt><dd>{p.libraryCount ?? p.library.length}</dd>
		<dt>Lands this turn</dt><dd>{p.landsPlayedThisTurn} of {p.maxLandsPerTurn}</dd>
		{#each chips as c}<dt class={c.tone}>{c.label}</dt><dd>{c.detail}</dd>{/each}
	</dl>
</Panel>

<style>
	dl {
		display: grid;
		grid-template-columns: minmax(7rem, auto) 1fr;
		gap: 0.5rem 1rem;
		margin: 0;
		font-size: 0.92rem;
		line-height: 1.4;
	}
	dt {
		font-weight: 600;
	}
	dt.bad {
		color: var(--t-red);
	}
	dt.gold {
		color: var(--t-gold);
	}
	dt.good {
		color: var(--t-mint);
	}
	dd {
		margin: 0;
		color: var(--t-body);
	}
</style>
