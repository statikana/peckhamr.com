<script lang="ts">
	/** The play screen: your deck, and the ways into a game. */
	import { shortName } from '../table/text.ts';
	import { cardTint } from '../table/tint.ts';
	import DeckPicker from './DeckPicker.svelte';
	import { cssUrl } from './lobbyView.ts';
	import type { LobbySummary, MagicClient } from './magicClient.svelte.ts';

	let { m }: { m: MagicClient } = $props();

	let picking = $state(false);
	// svelte-ignore state_referenced_locally
	let code = $state(m.invite);
	let leaving = $state('');
	const deck = $derived(m.deck);
	const about = (g: LobbySummary) =>
		`${g.status === 'active' ? 'In progress' : g.status === 'finished' ? 'Finished' : 'Waiting to start'}, ${g.playerCount} of ${g.maxPlayers} seats`;
</script>

{#if m.games.length}
	<section class="games">
		<h2 class="l-title">Your games</h2>
		{#each m.games as g (g.code)}
			<div class="game" class:live={g.status === 'active'}>
				<div class="info">
					<b>{g.name}</b>
					<small>{about(g)}</small>
				</div>
				{#if leaving === g.code}
					<span class="ask">{g.status === 'active' ? 'Leaving concedes. Sure?' : 'Give up your seat?'}</span>
					<button type="button" class="t-btn danger" disabled={m.busy !== ''} onclick={() => m.leave(g.code)}>Leave</button>
					<button type="button" class="t-btn" onclick={() => (leaving = '')}>Stay</button>
				{:else}
					<button type="button" class="t-btn quiet" onclick={() => (leaving = g.code)}>Leave</button>
					<button type="button" class="t-btn" class:main={g.status === 'active'} disabled={m.busy !== ''} onclick={() => m.join(g.code)}>
						{g.status === 'active' ? 'Resume' : 'Open'}
					</button>
				{/if}
			</div>
		{/each}
	</section>
{/if}

<section class="play">
	<button type="button" class="mydeck" onclick={() => (picking = true)} aria-label="Your deck: {deck?.name ?? 'none'}. Change deck">
		<span class="art" style:background-image="{cssUrl(deck?.commanders[0]?.artCropUrl)}, {cardTint(deck?.colorIdentity ?? [])}"></span>
		<span class="shade"></span>
		<span class="words">
			<small>Playing with</small>
			<b>{deck?.name ?? 'Loading decks...'}</b>
			{#if deck}<span>{deck.commanders.map((c) => shortName(c.name)).join(' and ')}</span>{/if}
			{#if deck && !deck.isLegal}<span class="gold">Not Commander legal yet, so your game will allow any deck</span>{/if}
		</span>
		<span class="t-btn change">Change deck</span>
	</button>

	<div class="ways">
		{#if m.isGuest}
			<h1>Join a game</h1>
			<p class="t-note">Guests can join any game with its code. Sign in to start your own and save decks.</p>
		{:else}
			<h1>Start a game</h1>
			<button type="button" class="t-btn main l-big" disabled={m.busy !== '' || !deck} onclick={() => m.newGame(true)}>
				{m.busy === 'bots' ? 'Setting up...' : 'Play against bots'}
			</button>
			<button type="button" class="t-btn l-big" disabled={m.busy !== '' || !deck} onclick={() => m.newGame(false)}>
				{m.busy === 'friends' ? 'Setting up...' : 'Play with friends'}
			</button>
			<p class="join-head">Or join one with a code</p>
		{/if}
		<form
			onsubmit={(e) => {
				e.preventDefault();
				void m.join(code);
			}}
		>
			<input type="text" placeholder="Code" aria-label="Game code" maxlength="8" autocomplete="off" autocapitalize="characters" spellcheck="false" bind:value={code} />
			<button type="submit" class="t-btn" class:main={m.isGuest} disabled={m.busy !== '' || !code.trim()}>{m.busy === 'join' ? 'Joining...' : 'Join'}</button>
		</form>
	</div>
</section>

{#if picking}<DeckPicker {m} selectedId={deck?.id ?? ''} onClose={() => (picking = false)} />{/if}

<style>
	.play {
		display: grid;
		grid-template-columns: minmax(0, 1.55fr) minmax(19rem, 1fr);
		gap: clamp(1.2rem, 3vw, 3rem);
		align-items: center;
		margin: auto 0;
		padding: 1rem 0 2rem;
	}
	.mydeck {
		position: relative;
		display: block;
		width: 100%;
		min-height: clamp(20rem, 58vh, 32rem);
		padding: 0;
		border: 1px solid var(--t-line);
		border-radius: 28px;
		background: var(--t-solid);
		text-align: left;
		cursor: pointer;
		overflow: hidden;
		box-shadow: var(--t-shadow);
	}
	.art,
	.shade {
		position: absolute;
		inset: 0;
	}
	.art {
		background-position: center 20%;
		background-size: cover;
		transition: transform 0.5s ease-out;
	}
	.mydeck:hover .art {
		transform: scale(1.03);
	}
	.shade {
		background: linear-gradient(transparent 30%, rgba(20, 10, 30, 0.86));
	}
	.words {
		position: absolute;
		inset: auto 1.6rem 1.5rem;
		display: grid;
		gap: 0.3rem;
		padding-right: 9rem;
		color: #fff;
		font-size: 0.98rem;
	}
	.words small {
		font-size: 0.86rem;
		opacity: 0.85;
	}
	.words b {
		font: 400 clamp(1.7rem, 1.2rem + 1.8vw, 2.7rem) / 1.05 var(--serif);
		letter-spacing: -0.01em;
		text-wrap: balance;
	}
	.gold {
		color: #ffd48f;
		font-size: 0.86rem;
	}
	.change {
		position: absolute;
		right: 1.4rem;
		bottom: 1.4rem;
		background: rgba(28, 16, 40, 0.72) !important;
		border-color: rgba(255, 255, 255, 0.28) !important;
		color: #fff;
	}
	.ways {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0.75rem;
	}
	h1 {
		margin: 0 0 0.4rem;
		font: 400 clamp(2.1rem, 1.6rem + 1.8vw, 3rem) / 1.05 var(--serif);
		letter-spacing: -0.02em;
	}
	.join-head {
		margin: 1.2rem 0 0;
		color: var(--t-body);
		font-size: 0.92rem;
	}
	form {
		display: flex;
		gap: 0.5rem;
	}
	form input {
		flex: 1;
		min-width: 0;
		min-height: 2.9rem;
	}
	form input:not(:placeholder-shown) {
		letter-spacing: 0.12em;
		text-transform: uppercase;
	}
	form .t-btn {
		min-width: 5.5rem;
	}
	.games {
		display: grid;
		gap: 0.6rem;
		padding-bottom: 1rem;
	}
	.game {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		padding: 0.65rem 0.8rem 0.65rem 1.1rem;
		border: 1px solid var(--t-line);
		border-radius: 18px;
		background: var(--t-card);
	}
	.live {
		border-color: var(--t-hot);
	}
	.info {
		flex: 1;
		display: grid;
		min-width: 10rem;
	}
	.info b {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.info small,
	.ask {
		color: var(--t-body);
		font-size: 0.84rem;
	}
	@media (max-width: 860px) {
		.play {
			grid-template-columns: minmax(0, 1fr);
			margin: 0;
			padding-top: 0.3rem;
		}
		.mydeck {
			min-height: 34vh;
		}
		.words {
			inset: auto 1.1rem 1.1rem;
			padding-right: 0;
		}
		.change {
			top: 0.9rem;
			right: 0.9rem;
			bottom: auto;
		}
		.info {
			min-width: 9rem;
		}
	}
</style>
