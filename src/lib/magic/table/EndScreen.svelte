<script lang="ts">
	import Panel from './Panel.svelte';
	import type { TableController } from './tableController.svelte.ts';
	import { personName } from './text.ts';

	let { t, onLeave }: { t: TableController; onLeave: () => void } = $props();

	const winner = $derived(t.gs.players.find((p) => p.playerId === t.gs.winnerPlayerId) ?? null);
	const won = $derived(winner?.playerId === t.me.playerId);
</script>

<Panel title={won ? 'You won' : winner ? `${personName(winner.username)} won` : 'It is a draw'} {actions}>
	<ul>
		{#each t.gs.players as p (p.playerId)}
			<li class:top={p.playerId === winner?.playerId}><b>{t.playerName(p.playerId)}</b><span>{p.life} life</span></li>
		{/each}
	</ul>
</Panel>

{#snippet actions()}<button type="button" class="t-btn main" onclick={onLeave}>Back to the lobby</button>{/snippet}

<style>
	ul {
		display: grid;
		gap: 0.4rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		justify-content: space-between;
		padding: 0.6rem 0.9rem;
		border-radius: var(--r);
		background: var(--t-card);
	}
	.top {
		background: var(--t-grad);
		color: #fff;
	}
</style>
