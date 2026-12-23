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

	// ---- the table; the classic one stays until the new one has proven itself ----
	let NewTable = $state.raw<Component<any> | null>(null);
	let ClassicTable = $state.raw<Component<any> | null>(null);
	const TABLE_KEY = 'magic-table-ui';
	let classic = $state(false);
	let theme = $state<'light' | 'dark'>('light');
	onMount(() => {
		theme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
		try {
			classic = localStorage.getItem(TABLE_KEY) === 'classic';
		} catch {}
	});
	function setClassic(on: boolean): void {
		classic = on;
		try {
			localStorage.setItem(TABLE_KEY, on ? 'classic' : 'new');
		} catch {}
	}
	function toggleTheme(): void {
		theme = theme === 'light' ? 'dark' : 'light';
		document.documentElement.setAttribute('data-theme', theme);
		try {
			localStorage.setItem('peckhamr-theme', theme);
		} catch {}
	}
	$effect(() => {
		// Fetched as soon as there's a room, so the table is ready when the game starts.
		if (!m.lobby) return;
		if (classic) {
			if (!ClassicTable) void import('../../lib/magic/ArenaTable.svelte').then((x) => (ClassicTable = x.default));
		} else if (!NewTable) void import('../../lib/magic/table/GameTable.svelte').then((x) => (NewTable = x.default));
	});
</script>

<svelte:head>
	<title>Commander | peckhamr.com</title>
</svelte:head>

{#if m.atTable && m.lobby?.gameState && m.user}
	{#if classic && ClassicTable}
		{#if m.error}
			<div class="err" role="alert">
				<span>{m.error}</span>
				<button type="button" onclick={() => (m.error = '')}>Close</button>
			</div>
		{/if}
		<button type="button" class="pill corner" onclick={() => setClassic(false)}>Use the new table</button>
		<ClassicTable
			gameState={m.lobby.gameState}
			user={m.user}
			lobbyCode={m.lobby.code}
			chatMessages={m.chat}
			{theme}
			botPaused={m.lobby.botResumeAt != null}
			onToggleTheme={toggleTheme}
			onGameAction={(a: any) => m.gameAction(a)}
			onSendChat={(text: string, kind?: 'chat' | 'emote') => m.sendChat(text, kind)}
			onLeaveMatch={() => (m.atTable = false)}
		/>
	{:else if !classic && NewTable}
		<svelte:boundary onerror={(e) => console.error('[magic] table failed', e)}>
			<NewTable
				gameState={m.lobby.gameState}
				user={m.user}
				lobbyCode={m.lobby.code}
				chatMessages={m.chat}
				error={m.error}
				onGameAction={(a: any) => m.gameAction(a)}
				onSendChat={(text: string) => m.sendChat(text)}
				onLeaveMatch={() => (m.atTable = false)}
				onUseClassic={() => setClassic(true)}
				onClearError={() => (m.error = '')}
			/>
			{#snippet failed(_error, reset)}
				<div class="wait">
					<p>The table hit a display problem. Your game is safe.</p>
					<button type="button" class="pill" onclick={reset}>Show the table again</button>
					<button type="button" class="pill" onclick={() => setClassic(true)}>Use the classic table</button>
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
	.corner {
		position: fixed;
		top: 2.3rem;
		right: 13rem;
		z-index: 190;
	}
	.err {
		position: fixed;
		top: 3.2rem;
		left: 50%;
		z-index: 250;
		translate: -50% 0;
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.5rem 1rem;
		border: 1px solid #ff6f7f;
		border-radius: 12px;
		background: #22141b;
		color: #ffb3bb;
		font: 0.85rem var(--sans);
	}
	.err button {
		border: 1px solid currentColor;
		border-radius: 8px;
		background: none;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}
</style>
