<script lang="ts">
	/** Before the game: who's playing, with what, and the start button. */
	import ManaSymbol from '../ManaSymbol.svelte';
	import { personName, plain, shortName } from '../table/text.ts';
	import { cardTint } from '../table/tint.ts';
	import type { LobbySeat, MagicLobby, MagicUser } from '../types.ts';
	import { feedTailTrigger, stickyBottom } from '../ui/stickyScroll.ts';
	import DeckPicker from './DeckPicker.svelte';
	import { cssUrl, filledSeats, houseRules, startBlocker } from './lobbyView.ts';
	import type { MagicClient } from './magicClient.svelte.ts';
	import RulesPanel from './RulesPanel.svelte';

	let { m, lobby, user }: { m: MagicClient; lobby: MagicLobby; user: MagicUser } = $props();

	let picking = $state(false);
	let rulesOpen = $state(false);
	let leaving = $state(false);
	let message = $state('');
	let chatForceNonce = $state(0);

	const waiting = $derived(lobby.status === 'waiting');
	const running = $derived(lobby.status === 'active' && lobby.gameState !== null);
	const myDeckId = $derived(lobby.seats.find((s) => s.userId === user.id)?.deckId ?? '');
	const host = $derived(lobby.seats.find((s) => s.userId === lobby.hostUserId)?.username ?? 'the host');
	const blocker = $derived(startBlocker(lobby));
	const house = $derived(houseRules(lobby.rules));
	const taken = (s: LobbySeat) => s.userId !== null || s.isBot;
</script>

<div class="head">
	<button type="button" class="t-btn quiet" onclick={() => m.closeRoom()}>Back</button>
	<h1 class="l-title">{lobby.name}</h1>
	{#if leaving}
		<span class="ask">{running ? 'Leaving concedes. Sure?' : 'Give up your seat?'}</span>
		<button type="button" class="t-btn danger" disabled={m.busy !== ''} onclick={() => m.leave(lobby.code)}>Leave</button>
		<button type="button" class="t-btn" onclick={() => (leaving = false)}>Stay</button>
	{:else}
		<button type="button" class="t-btn quiet" onclick={() => (leaving = true)}>Leave game</button>
	{/if}
</div>

<div class="room">
	<div class="seats">
		{#each lobby.seats as seat (seat.seatIndex)}
			{@const mine = seat.userId === user.id}
			{#if taken(seat)}
				<article class="seat" class:mine>
					<div class="art" style:background-image="{cssUrl(seat.commanderArtUrl)}, {cardTint(seat.colorIdentity)}"></div>
					<div class="shade"></div>
					<div class="top">
						{#if seat.userId === lobby.hostUserId}<span class="tag">Host</span>{/if}
						{#if seat.isBot}<span class="tag">Bot</span>{:else if seat.isGuest}<span class="tag">Guest</span>{/if}
						{#if m.isHost && seat.isBot && waiting}
							<button type="button" class="t-btn on-art" disabled={m.busy !== ''} onclick={() => m.removeBot(seat.seatIndex)}>Remove</button>
						{:else if m.isHost && seat.userId && !mine}
							<button type="button" class="t-btn on-art" disabled={m.busy !== ''} onclick={() => seat.userId && m.makeHost(seat.userId)}>Make host</button>
						{/if}
					</div>
					<div class="words">
						<b>{mine ? 'You' : personName(seat.username)}</b>
						<span class="deck">{seat.deckName || 'No deck'}</span>
						<span class="sub">
							<span>{seat.commanderNames.map(shortName).join(' and ')}</span>
							<span class="mana">{#each seat.colorIdentity as c}<ManaSymbol symbol={c} size={15} />{/each}</span>
						</span>
						{#if mine && waiting}
							<button type="button" class="t-btn on-art change" disabled={m.busy !== ''} onclick={() => (picking = true)}>Change deck</button>
						{/if}
					</div>
				</article>
			{:else}
				<article class="seat open">
					<b>Open seat</b>
					<button type="button" class="t-btn" onclick={() => m.copyInvite()}>Copy invite link</button>
					{#if m.isHost && waiting}
						<button type="button" class="t-btn" disabled={m.busy !== ''} onclick={() => m.addBot(seat.seatIndex)}>
							{m.busy === `seat${seat.seatIndex}` ? 'Adding...' : 'Add a bot'}
						</button>
					{/if}
				</article>
			{/if}
		{/each}
	</div>

	<aside>
		<div class="l-box invite">
			<div>
				<small>Game code</small>
				<div class="l-code">{lobby.code}</div>
			</div>
			<button type="button" class="t-btn" onclick={() => m.copyInvite()}>Copy link</button>
		</div>

		<div class="l-box rules">
			<div>
				<small>Rules</small>
				<div class="t-row chips">
					{#each house as chip (chip)}<span class="t-chip gold">{chip}</span>{:else}<span>Standard Commander</span>{/each}
				</div>
			</div>
			<button type="button" class="t-btn" onclick={() => (rulesOpen = true)}>{m.isHost ? 'Change' : 'See all'}</button>
		</div>

		<div class="l-box chat">
			<div class="feed" use:stickyBottom={{ trigger: feedTailTrigger(m.chat), forceNonce: chatForceNonce }}>
				{#each m.chat as line (line.id)}
					<p class:sys={line.kind === 'system'}>{#if line.kind !== 'system'}<b>{line.username}</b> {/if}{line.kind === 'system' ? plain(line.message) : line.message}</p>
				{/each}
			</div>
			<form
				onsubmit={(e) => {
					e.preventDefault();
					const text = message.trim();
					if (!text) return;
					message = '';
					chatForceNonce += 1;
					void m.sendChat(text);
				}}
			>
				<input type="text" placeholder="Say something" aria-label="Message" bind:value={message} />
				<button type="submit" class="t-btn" disabled={!message.trim()}>Send</button>
			</form>
		</div>
	</aside>
</div>

<div class="go">
	{#if running}
		<button type="button" class="t-btn main l-big" onclick={() => (m.atTable = true)}>Back to the table</button>
	{:else if lobby.status === 'finished'}
		<span>This game is over.</span>
	{:else if m.isHost}
		{#if blocker}<span>{blocker}</span>{/if}
		<button type="button" class="t-btn main l-big" disabled={blocker !== '' || m.busy !== ''} onclick={() => m.startGame()}>
			{m.busy === 'start' ? 'Dealing...' : blocker ? 'Start' : `Start with ${filledSeats(lobby)} players`}
		</button>
	{:else}
		<span>Waiting for {host} to start</span>
	{/if}
</div>

{#if picking}
	<DeckPicker {m} selectedId={myDeckId} strict={lobby.rules.deckValidationMode === 'strict_commander'} onClose={() => (picking = false)} />
{/if}
{#if rulesOpen}<RulesPanel {m} rules={lobby.rules} {waiting} onClose={() => (rulesOpen = false)} />{/if}

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.6rem;
		margin-bottom: 1rem;
	}
	.head h1 {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.head > .t-btn:first-child {
		margin-left: -0.9rem;
	}
	.ask {
		color: var(--t-body);
		font-size: 0.88rem;
	}
	.room {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 20rem;
		gap: 1rem;
		flex: 1;
	}
	.seats {
		display: grid;
		grid-template-columns: 1fr 1fr;
		grid-auto-rows: minmax(14.5rem, 1fr);
		gap: 1rem;
	}
	.seat {
		position: relative;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		border: 1px solid var(--t-line);
		border-radius: 22px;
		background: var(--t-solid);
		overflow: hidden;
		color: #fff;
	}
	.mine {
		border-color: var(--t-hot);
		box-shadow: 0 0 0 1px var(--t-hot);
	}
	.art,
	.shade {
		position: absolute;
		inset: 0;
	}
	.art {
		background-position: center 20%;
		background-size: cover;
	}
	.shade {
		background: linear-gradient(rgba(20, 10, 30, 0.3), transparent 35%, rgba(20, 10, 30, 0.88) 88%);
	}
	.top {
		position: relative;
		display: flex;
		align-items: center;
		gap: 0.4rem;
		min-height: 3.5rem;
		padding: 0.7rem 0.8rem;
	}
	.top .t-btn {
		margin-left: auto;
	}
	.tag {
		padding: 0.12rem 0.6rem;
		border-radius: 999px;
		background: rgba(28, 16, 40, 0.75);
		font-size: 0.76rem;
		font-weight: 600;
	}
	.on-art {
		background: rgba(28, 16, 40, 0.72) !important;
		border-color: rgba(255, 255, 255, 0.28) !important;
		color: #fff !important;
	}
	.on-art:hover:not(:disabled) {
		background: rgba(70, 45, 100, 0.9) !important;
	}
	.words {
		position: relative;
		display: grid;
		gap: 0.15rem;
		padding: 0 1rem 0.95rem;
	}
	.words b,
	.open b {
		font: 400 1.6rem/1.1 var(--serif);
	}
	.deck {
		font-size: 0.92rem;
		font-weight: 600;
	}
	.sub {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.6rem;
		font-size: 0.85rem;
		opacity: 0.92;
	}
	.mana {
		display: flex;
		gap: 2px;
	}
	.change {
		justify-self: start;
		margin-top: 0.5rem;
	}
	.open {
		align-items: center;
		justify-content: center;
		gap: 0.6rem;
		border-style: dashed;
		background: transparent;
		color: var(--t-ink);
	}
	.open b {
		margin-bottom: 0.3rem;
		color: var(--t-body);
	}
	aside {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		min-width: 0;
	}
	aside small {
		color: var(--t-soft);
		font-size: 0.82rem;
	}
	.invite,
	.rules {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.8rem;
		padding: 0.85rem 0.9rem 0.85rem 1.1rem;
	}
	.l-code {
		margin-top: 0.3rem;
	}
	.chips {
		gap: 0.3rem;
		margin-top: 0.25rem;
	}
	.chat {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.7rem;
		min-height: 13rem;
		padding: 0.9rem;
	}
	.feed {
		flex: 1 1 0;
		min-height: 6rem;
		overflow-y: auto;
		font-size: 0.9rem;
		line-height: 1.4;
	}
	.feed p {
		margin: 0 0 0.45rem;
		overflow-wrap: anywhere;
	}
	.feed b {
		margin-right: 0.35rem;
	}
	.feed .sys {
		color: var(--t-soft);
		font-size: 0.82rem;
	}
	.chat form {
		display: flex;
		gap: 0.4rem;
	}
	.chat input {
		flex: 1;
		min-width: 0;
	}
	.go {
		position: sticky;
		bottom: 0;
		z-index: 5;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 1rem;
		margin-top: 1rem;
		padding: 0.8rem 0 calc(0.8rem + env(safe-area-inset-bottom));
		color: var(--t-body);
	}
	.go .l-big {
		min-width: 20rem;
		box-shadow: var(--t-shadow);
	}
	@media (max-width: 860px) {
		.room {
			grid-template-columns: 1fr;
			flex: none;
		}
		.seats {
			grid-template-columns: 1fr;
			grid-auto-rows: auto;
			gap: 0.6rem;
		}
		.seat {
			min-height: 7.4rem;
		}
		.mine {
			min-height: 11rem;
		}
		.top {
			position: absolute;
			inset: 0 0 auto;
			z-index: 1;
			align-items: flex-start;
		}
		.words {
			margin-top: auto;
			padding-top: 2.9rem;
		}
		.open {
			flex-flow: row wrap;
			min-height: 5rem;
			padding: 0.7rem;
		}
		.open b {
			width: auto;
			margin: 0 auto 0 0.4rem;
			font-size: 1.3rem;
		}
		.go {
			flex-direction: column;
			gap: 0.4rem;
			margin: 0.6rem -1rem -2rem;
			padding: 0.8rem 1rem calc(0.9rem + env(safe-area-inset-bottom));
			border-top: 1px solid var(--t-line);
			border-radius: 22px 22px 0 0;
			background: var(--t-solid);
		}
		.go .l-big {
			width: 100%;
			min-width: 0;
		}
	}
</style>
