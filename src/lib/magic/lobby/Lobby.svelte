<script lang="ts">
	/** Everything outside a game: signing in, setting up games, decks. */
	import type { Component } from 'svelte';
	import ToolsButton from '../../bloom/ToolsButton.svelte';
	import '../table/table.css';
	import { switchTableMode, tableMode } from '../table/tableMode.svelte.ts';
	import Home from './Home.svelte';
	import './lobby.css';
	import type { MagicClient } from './magicClient.svelte.ts';
	import Room from './Room.svelte';
	import Welcome from './Welcome.svelte';

	let { m, homeHref }: { m: MagicClient; homeHref: string } = $props();

	// Reading cards needs the rules compiler, so the deck screens load only when opened.
	let Decks = $state.raw<Component<{ m: MagicClient }> | null>(null);
	$effect(() => {
		if (m.tab === 'decks' && !Decks) void import('./Decks.svelte').then((x) => (Decks = x.default));
	});

	let menu = $state(false);
	let top = $state<HTMLElement | null>(null);
	$effect(() => {
		// A new screen starts at its top.
		void [m.tab, m.openDeck?.id, m.lobby?.code];
		window.scrollTo(0, 0);
	});
</script>

<svelte:window
	onpointerdown={(e) => {
		if (menu && !top?.contains(e.target as Node)) menu = false;
	}}
	onkeydown={(e) => e.key === 'Escape' && (menu = false)}
/>

<div class="gt lob" data-mode={tableMode.value}>
	<header bind:this={top}>
		<a class="home" href={homeHref} aria-label="Back to peckhamr.com">RP<span>.</span></a>
		{#if m.user}
			<nav aria-label="Magic">
				<button type="button" class:on={m.tab === 'play'} aria-current={m.tab === 'play' ? 'page' : undefined} onclick={() => (m.tab = 'play')}>Play</button>
				<button
					type="button"
					class:on={m.tab === 'decks'}
					aria-current={m.tab === 'decks' ? 'page' : undefined}
					onclick={() => {
						m.openDeck = null;
						m.tab = 'decks';
					}}>Decks</button
				>
			</nav>
		{/if}
		<div class="who">
			{#if m.user}
				<button type="button" class="t-btn" aria-expanded={menu} onclick={() => (menu = !menu)}><span class="name">{m.user.username}</span></button>
				{#if menu}
					<div class="menu">
						<button type="button" class="t-btn quiet" onclick={switchTableMode}>{tableMode.value === 'dark' ? 'Light look' : 'Dark look'}</button>
						<button
							type="button"
							class="t-btn quiet"
							onclick={() => {
								menu = false;
								void m.signOut();
							}}>{m.isGuest ? 'Leave guest mode' : 'Sign out'}</button
						>
					</div>
				{/if}
			{:else}
				<button type="button" class="t-btn quiet" onclick={switchTableMode}>{tableMode.value === 'dark' ? 'Light look' : 'Dark look'}</button>
			{/if}
		</div>
		<ToolsButton class="t-btn tools" />
	</header>

	{#if m.error}
		<div class="toast bad" role="alert">
			<span>{m.error}</span>
			<button type="button" class="t-btn quiet" onclick={() => (m.error = '')}>Close</button>
		</div>
	{:else if m.notice}
		<div class="toast" role="status">{m.notice}</div>
	{/if}

	<main>
		{#if m.loading}
			<p class="wait">Shuffling up...</p>
		{:else if !m.user}
			<Welcome {m} />
		{:else if m.tab === 'decks'}
			{#if Decks}<Decks {m} />{:else}<p class="wait">Getting your decks...</p>{/if}
		{:else if m.lobby}
			{#key m.lobby.code}<Room {m} lobby={m.lobby} user={m.user} />{/key}
		{:else}
			<Home {m} />
		{/if}
	</main>
</div>

<style>
	.lob {
		position: relative;
		display: flex;
		flex-direction: column;
		min-height: 100dvh;
		background:
			radial-gradient(60rem 34rem at 10% 0, var(--t-wash-1), transparent 70%),
			radial-gradient(60rem 40rem at 95% 12rem, var(--t-wash-2), transparent 70%),
			linear-gradient(var(--t-bg-2), var(--t-bg) 60rem);
	}
	header {
		display: flex;
		align-items: center;
		gap: 1rem;
		width: 100%;
		max-width: 76rem;
		margin: 0 auto;
		padding: 0.9rem 1.25rem;
	}
	.home {
		color: var(--t-ink);
		font: 400 1.5rem/1 var(--serif);
		padding: 0.4rem 0;
	}
	.home span {
		color: var(--t-hot);
	}
	nav {
		display: flex;
		gap: 0.2rem;
		padding: 0.2rem;
		border: 1px solid var(--t-line);
		border-radius: 999px;
		background: var(--t-card);
	}
	nav button {
		min-height: 2.3rem;
		padding: 0.3rem 1.1rem;
		border: 0;
		border-radius: 999px;
		background: none;
		color: var(--t-body);
		font-size: 0.92rem;
		font-weight: 600;
		cursor: pointer;
	}
	nav button:hover {
		color: var(--t-ink);
	}
	nav button.on {
		background: var(--t-raise);
		color: var(--t-ink);
	}
	.who {
		position: relative;
		min-width: 0;
		margin-left: auto;
	}
	.who > .t-btn {
		max-width: 100%;
	}
	.name {
		max-width: 11rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.menu {
		position: absolute;
		top: calc(100% + 0.4rem);
		right: 0;
		z-index: 20;
		display: grid;
		min-width: 11rem;
		padding: 0.4rem;
		border: 1px solid var(--t-line);
		border-radius: 18px;
		background: var(--t-solid);
		box-shadow: var(--t-shadow);
	}
	.menu .t-btn {
		justify-content: flex-start;
	}
	header :global(.tools) {
		flex: none;
	}
	main {
		flex: 1;
		display: flex;
		flex-direction: column;
		width: 100%;
		max-width: 76rem;
		margin: 0 auto;
		padding: 1rem 1.25rem 3rem;
	}
	.wait {
		margin: 20vh auto;
		color: var(--t-body);
		font: 400 1.5rem/1.2 var(--serif);
	}
	.toast {
		position: fixed;
		top: 4.6rem;
		left: 50%;
		z-index: 110;
		translate: -50% 0;
		display: flex;
		align-items: center;
		gap: 0.6rem;
		width: max-content;
		max-width: min(36rem, calc(100vw - 2rem));
		padding: 0.65rem 1.1rem;
		border: 1px solid var(--t-line);
		border-radius: 18px;
		background: var(--t-solid);
		box-shadow: var(--t-shadow);
		font-size: 0.92rem;
		line-height: 1.4;
	}
	.toast.bad {
		border-color: var(--t-red);
	}
	@media (max-width: 700px) {
		header {
			gap: 0.6rem;
			padding: 0.7rem 1rem;
		}
		nav button {
			min-height: 2.6rem;
			padding: 0.3rem 0.95rem;
		}
		main {
			padding: 0.6rem 1rem 2rem;
		}
		.name {
			max-width: 6.5rem;
		}
		header :global(.tools) {
			min-height: 2.6rem;
			padding-inline: 0.7rem;
		}
	}
</style>
