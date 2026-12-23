<script lang="ts">
	import Panel from '../table/Panel.svelte';
	import { DEFAULT_LOBBY_RULES, type LobbyRulesConfig } from '../types.ts';
	import { houseRules, RULE_ROWS, rulePatch, ruleValue } from './lobbyView.ts';
	import type { MagicClient } from './magicClient.svelte.ts';

	let { m, rules, waiting, onClose }: { m: MagicClient; rules: LobbyRulesConfig; waiting: boolean; onClose: () => void } = $props();

	const changed = $derived(houseRules(rules).length > 0);
	// Once a game runs it keeps the rules it started with; only bot speed still counts.
	const locked = (key: string) => !m.isHost || (!waiting && key !== 'botSpeed');
</script>

<Panel title={m.isHost ? 'House rules' : 'Rules for this game'} overTable={false} {onClose} closeLabel="Done">
	{#if !m.isHost}<p class="t-note">Only the host can change these.</p>
	{:else if !waiting}<p class="t-note">The game has started, so only bot speed can change.</p>{/if}
	{#each RULE_ROWS as row (row.key)}
		{@const value = ruleValue(rules, row.key)}
		<label class:changed={value !== row.options[0].value}>
			<span>{row.label}</span>
			<select
				{value}
				disabled={locked(row.key) || m.busy !== ''}
				onchange={async (e) => {
					const el = e.currentTarget;
					await m.setRules(rulePatch(row.key, el.value));
					// Shows what the server kept, also when it said no.
					el.value = ruleValue(m.lobby?.rules ?? rules, row.key);
				}}
			>
				{#each row.options as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
				{#if !row.options.some((o) => o.value === value)}<option {value}>{row.chip(value)}</option>{/if}
			</select>
		</label>
	{/each}
	{#snippet actions()}
		{#if m.isHost && waiting && changed}
			<button type="button" class="t-btn quiet" disabled={m.busy !== ''} onclick={() => m.setRules(DEFAULT_LOBBY_RULES)}>Back to standard</button>
		{/if}
	{/snippet}
</Panel>

<style>
	label {
		display: grid;
		grid-template-columns: 1fr minmax(9rem, 12.5rem);
		align-items: center;
		gap: 0.8rem;
		font-size: 0.93rem;
	}
	.changed span {
		color: var(--t-gold);
		font-weight: 600;
	}
	select {
		width: 100%;
	}
	select:disabled {
		opacity: 0.75;
	}
</style>
