<script lang="ts">
	/** Shows the lobby or the table. State and server calls live in MagicClient. */
	import { onMount, type Component } from 'svelte';
	import { replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { appUrl } from '../../lib/apps';
	import Lobby from '../../lib/magic/lobby/Lobby.svelte';
	import { MagicClient } from '../../lib/magic/lobby/magicClient.svelte';
	import '../../lib/magic/table/table.css';

	const m = new MagicClient();
	onMount(() => m.start(new URLSearchParams(window.location.search)));

	$effect(() => {
		// The address names the open game, so a reload comes back to it.
		if (m.loading || (!m.user && m.invite)) return;
		const want = appUrl('magic', m.lobby ? `/?join=${m.lobby.code}` : '/');
		if (window.location.pathname.replace(/\/$/, '') + window.location.search !== want.replace(/\/(?=\?|$)/, '')) replaceState(want, {});
	});

	let Table = $state.raw<Component<any> | null>(null);
	$effect(() => {
		// Fetched as soon as there's a room, so the table is ready when the game starts.
		if (m.lobby && !Table) void import('../../lib/magic/table/GameTable.svelte').then((x) => (Table = x.default));
	});
</script>

<svelte:head>
	<title>Commander | peckhamr.com</title>
</svelte:head>

{#if m.atTable && m.lobby?.gameState && m.user}
	{#if Table}
		<svelte:boundary onerror={(e) => console.error('[magic] table failed', e)}>
			<Table
				gameState={m.lobby.gameState}
				user={m.user}
				lobbyCode={m.lobby.code}
				chatMessages={m.chat}
				error={m.error}
				onGameAction={(a: any) => m.gameAction(a)}
				onSendChat={(text: string) => m.sendChat(text)}
				onLeaveMatch={() => (m.atTable = false)}
				onClearError={() => (m.error = '')}
			/>
			{#snippet failed(_error, reset)}
				<div class="wait">
					<p>The table hit a display problem. Your game is safe.</p>
					<button type="button" class="pill" onclick={reset}>Show the table again</button>
				</div>
			{/snippet}
		</svelte:boundary>
	{:else}
		<div class="wait"><p>Setting up the table...</p></div>
	{/if}
{:else}
	<Lobby {m} homeHref={appUrl('home', '/', page.url)} />
{/if}

<style>
	.wait {
		display: flex;
		flex-wrap: wrap;
		place-content: center;
		gap: 0.6rem;
		min-height: 100dvh;
		background: #1b1325;
		color: #fbf3ff;
	}
	.wait p {
		width: 100%;
		text-align: center;
		font: 400 1.5rem/1.2 var(--serif);
	}
	.pill {
		padding: 0.5rem 1rem;
		border: 0;
		border-radius: 999px;
		background: linear-gradient(100deg, #e8386f, #7a50f0);
		color: #fff;
		font: 600 0.85rem var(--sans);
		cursor: pointer;
	}
</style>
