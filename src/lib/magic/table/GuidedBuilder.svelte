<script lang="ts">
	/** Applies by hand what a card says, for the few abilities the engine doesn't automate. */
	import type { CounterType, GuidedOperation, ZoneType } from '../types.ts';
	import { resolveCardInstanceDisplay } from '../ui/promptViewModel.ts';
	import type { TableController } from './tableController.svelte.ts';

	let { t, operations = $bindable([]) }: { t: TableController; operations?: GuidedOperation[] } = $props();

	type Op = GuidedOperation['op'];
	const OPS: Record<Op, string> = {
		draw_cards: 'Draw cards',
		modify_life: 'Gain or lose life',
		deal_damage: 'Deal damage',
		move_zone: 'Move a card',
		add_counter: 'Add or remove counters',
		create_token: 'Create tokens',
		tap: 'Tap',
		untap: 'Untap',
		mill: 'Mill cards'
	};
	const COUNTERS: CounterType[] = ['+1/+1', '-1/-1', 'loyalty', 'charge', 'shield', 'stun', 'lore', 'time', 'age'];
	const ZONES: ZoneType[] = ['battlefield', 'hand', 'graveyard', 'exile', 'library', 'command'];

	let op = $state<Op>('draw_cards');
	let targetId = $state('');
	let amount = $state(1);
	let zone = $state<ZoneType>('graveyard');
	let counter = $state<CounterType>('+1/+1');
	let token = $state({ name: 'Token', power: 1, toughness: 1 });

	const targets = $derived.by(() => {
		const out: Array<{ id: string; label: string; zone: string }> = t.gs.players.map((p) => ({ id: p.playerId, label: t.playerName(p.playerId), zone: 'player' }));
		for (const p of t.gs.players) {
			for (const z of ['battlefield', 'graveyard', 'exile', 'command'] as const) {
				for (const c of p[z]) {
					const name = resolveCardInstanceDisplay(c, z, t.me.playerId).displayCard.name;
					out.push({ id: c.instanceId, label: `${name} (${t.playerName(p.playerId)}, ${z})`, zone: z });
				}
			}
		}
		for (const c of t.me.hand) out.push({ id: c.instanceId, label: `${c.card.name} (your hand)`, zone: 'hand' });
		return out;
	});
	const fits = $derived(
		targets.filter((x) => {
			if (op === 'draw_cards' || op === 'mill' || op === 'modify_life') return x.zone === 'player';
			if (op === 'deal_damage') return x.zone === 'player' || x.zone === 'battlefield';
			if (op === 'move_zone') return x.zone !== 'player';
			return op !== 'create_token' && x.zone === 'battlefield';
		})
	);
	const target = $derived(fits.find((x) => x.id === targetId) ?? null);
	const optional = $derived(op === 'draw_cards' || op === 'mill');
	const signed = $derived(op === 'modify_life' || op === 'add_counter');
	const hasAmount = $derived(op !== 'move_zone' && op !== 'tap' && op !== 'untap');

	function describe(o: GuidedOperation): string {
		const who = targets.find((x) => x.id === o.targetId)?.label ?? 'You';
		const n = o.amount ?? 0;
		const sign = n > 0 ? `+${n}` : `${n}`;
		switch (o.op) {
			case 'draw_cards': return `${who}: draw ${n}`;
			case 'mill': return `${who}: mill ${n}`;
			case 'modify_life': return `${who}: ${sign} life`;
			case 'deal_damage': return `${n} damage to ${who}`;
			case 'move_zone': return `${who} to ${o.destinationZone}`;
			case 'add_counter': return `${sign} ${o.counterType} on ${who}`;
			case 'create_token': return `${n} × ${o.tokenName} ${o.tokenPower}/${o.tokenToughness}`;
			default: return `${OPS[o.op]} ${who}`;
		}
	}
	function add(): void {
		const n = Math.trunc(Number(amount) || 0);
		const next: GuidedOperation = { op };
		if (target) next.targetId = target.id;
		if (op === 'move_zone') next.destinationZone = zone;
		if (op === 'add_counter') next.counterType = counter;
		if (op === 'create_token') {
			next.tokenName = token.name;
			next.tokenPower = Math.max(0, Math.trunc(token.power || 0));
			next.tokenToughness = Math.max(0, Math.trunc(token.toughness || 0));
		}
		if (hasAmount) next.amount = signed ? n : Math.max(1, n);
		operations = [...operations, next];
	}
</script>

<div class="form">
	<label>Do <select bind:value={op}>{#each Object.entries(OPS) as [k, v] (k)}<option value={k}>{v}</option>{/each}</select></label>
	{#if op !== 'create_token'}
		<label>To <select bind:value={targetId}>
			<option value="">{optional ? 'You' : 'Choose'}</option>
			{#each fits as x (x.id)}<option value={x.id}>{x.label}</option>{/each}
		</select></label>
	{/if}
	{#if op === 'move_zone'}<label>Where <select bind:value={zone}>{#each ZONES as z (z)}<option value={z}>{z}</option>{/each}</select></label>{/if}
	{#if op === 'add_counter'}<label>Counter <select bind:value={counter}>{#each COUNTERS as c (c)}<option value={c}>{c}</option>{/each}</select></label>{/if}
	{#if op === 'create_token'}
		<label>Name <input type="text" maxlength="40" bind:value={token.name} /></label>
		<label>Power <input type="number" min="0" max="100" bind:value={token.power} /></label>
		<label>Toughness <input type="number" min="0" max="100" bind:value={token.toughness} /></label>
	{/if}
	{#if hasAmount}<label>{signed ? 'Amount, minus to remove' : 'Amount'} <input type="number" min={signed ? -100 : 1} max="100" bind:value={amount} /></label>{/if}
	<button type="button" class="t-btn" disabled={op !== 'create_token' && !optional && !target} onclick={add}>Add step</button>
</div>
{#if operations.length}
	<ol>
		{#each operations as o, i (i)}
			<li>{describe(o)} <button type="button" class="t-btn quiet" onclick={() => (operations = operations.filter((_, k) => k !== i))}>Remove</button></li>
		{/each}
	</ol>
{:else}
	<p class="t-note">Add each thing the card does, in order. Then finish.</p>
{/if}

<style>
	.form {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
		gap: 0.7rem;
		align-items: end;
	}
	label {
		display: grid;
		gap: 0.25rem;
		min-width: 0;
		color: var(--t-body);
		font-size: 0.8rem;
	}
	label > :global(*) {
		width: 100%;
	}
	ol {
		margin: 0;
		padding-left: 1.3rem;
	}
</style>
