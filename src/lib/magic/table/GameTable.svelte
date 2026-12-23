<script lang="ts">
	/** The game table. State and rules calls live in TableController; this lays things out and handles keys. */
	import { untrack } from 'svelte';
	import ManaSymbol from '../ManaSymbol.svelte';
	import ManaText from '../ManaText.svelte';
	import type { GameActionPayload, GameState, MagicChatMessage } from '../types.ts';
	import AbilityMenu from './AbilityMenu.svelte';
	import Arrows from './Arrows.svelte';
	import BoardArea from './BoardArea.svelte';
	import CardFace from './CardFace.svelte';
	import CastPanel from './CastPanel.svelte';
	import DividePanel from './DividePanel.svelte';
	import Dock from './Dock.svelte';
	import EndScreen from './EndScreen.svelte';
	import Hand from './Hand.svelte';
	import InspectPanel from './InspectPanel.svelte';
	import ModePanel from './ModePanel.svelte';
	import Mulligan from './Mulligan.svelte';
	import Panel from './Panel.svelte';
	import Peek from './Peek.svelte';
	import Plate from './Plate.svelte';
	import PlayerPanel from './PlayerPanel.svelte';
	import PromptPanel from './PromptPanel.svelte';
	import SideDrawer from './SideDrawer.svelte';
	import StackFloat from './StackFloat.svelte';
	import { floatingMana } from './status.ts';
	import './table.css';
	import { TableController } from './tableController.svelte.ts';
	import { switchTableMode, tableMode } from './tableMode.svelte.ts';
	import { plain } from './text.ts';
	import TurnTrack from './TurnTrack.svelte';
	import XPanel from './XPanel.svelte';
	import ZonePanel from './ZonePanel.svelte';

	let {
		gameState,
		user,
		lobbyCode,
		chatMessages,
		error = '',
		onGameAction,
		onSendChat,
		onLeaveMatch,
		onUseClassic,
		onClearError
	}: {
		gameState: GameState;
		user: { id: string };
		lobbyCode: string;
		chatMessages: MagicChatMessage[];
		error?: string;
		onGameAction: (action: GameActionPayload) => void | Promise<void>;
		onSendChat: (message: string) => void | Promise<void>;
		onLeaveMatch: () => void;
		onUseClassic: () => void;
		onClearError: () => void;
	} = $props();

	const t = new TableController({ gameState: () => gameState, viewerId: () => user.id, send: (a) => onGameAction(a) });

	let menuOpen = $state(false);
	let conceding = $state(false);
	let drawer = $state(false);
	let drawerTab = $state<'log' | 'chat'>('log');
	let seenChat = $state(untrack(() => chatMessages.length));
	$effect(() => {
		if (drawer && drawerTab === 'chat') seenChat = chatMessages.length;
	});
	const unread = $derived(Math.max(0, chatMessages.length - seenChat));

	const mana = $derived(floatingMana(t.me.manaPool as unknown as Record<string, number>, t.status(t.me.playerId)));

	// What opponents just did, shown briefly since their plays can come and go between two updates.
	let news = $state.raw<Array<{ id: string; text: string }>>([]);
	let lastLogId = untrack(() => gameState.log[gameState.log.length - 1]?.id ?? '');
	$effect(() => {
		const log = gameState.log;
		const newest = log[log.length - 1]?.id ?? '';
		if (newest === lastLogId) return;
		const from = log.findIndex((e) => e.id === lastLogId);
		lastLogId = newest;
		const fresh = log
			.slice(from + 1)
			.filter((e) => e.actorId && e.actorId !== t.me.playerId && e.kind === 'cast')
			.slice(-3)
			.map((e) => ({ id: e.id, text: plain(e.text) }));
		if (fresh.length === 0) return;
		untrack(() => (news = [...news, ...fresh].slice(-3)));
		const ids = new Set(fresh.map((f) => f.id));
		setTimeout(() => (news = news.filter((n) => !ids.has(n.id))), 5000);
	});

	let banner = $state(0);
	let wasMine: boolean | null = null;
	$effect(() => {
		const mine = t.isMyTurn && gameState.status === 'active';
		if (mine && wasMine === false) banner++;
		wasMine = mine;
	});

	$effect(() => {
		const n = t.notice;
		if (!n) return;
		const timer = setTimeout(() => (t.notice = null), 3200);
		return () => clearTimeout(timer);
	});
	$effect(() => {
		if (!error) return;
		const timer = setTimeout(onClearError, 6000);
		return () => clearTimeout(timer);
	});

	let tabbing = false;
	function onkeydown(e: KeyboardEvent): void {
		if (e.key === 'Tab') tabbing = true;
		const el = e.target as HTMLElement;
		if (el.closest('input, textarea, select')) return;
		if (e.key === 'Escape') {
			if (conceding) conceding = false;
			else if (menuOpen) menuOpen = false;
			else if (!t.cancel() && drawer) drawer = false;
			return;
		}
		if ((e.key !== 'Enter' && e.key !== ' ') || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
		// A control the player tabbed to keeps its keys; one left focused by a click doesn't.
		if ((tabbing && el.matches('button, a')) || el.closest('[role="dialog"]')) return;
		if (menuOpen || conceding) return;
		e.preventDefault();
		if (el !== document.body) el.blur();
		if (e.shiftKey) void t.endTurn();
		else void t.primary();
	}
</script>

<svelte:window {onkeydown} onpointerdowncapture={() => (tabbing = false)} />

<div
	class="gt"
	class:dragging={t.drag !== null}
	data-mode={tableMode.value}
	role="application"
	aria-label="Game table"
	onpointerdown={(e) => {
		const el = e.target as HTMLElement;
		if (menuOpen && !el.closest('.menu-wrap')) menuOpen = false;
		if (t.raisedId && !t.raised && !el.closest('[data-hand-zone]')) t.lower();
	}}
>
	<header>
		<div class="plates">
			{#each t.opponents as p (p.playerId)}<Plate {t} player={p} focused={p.playerId === t.focused?.playerId} />{/each}
		</div>
		<div class="tools">
			<button type="button" class="t-btn" onclick={() => (drawer = !drawer)} aria-expanded={drawer}>
				Log{#if unread > 0}<span class="unread" aria-label="{unread} new messages">{unread}</span>{/if}
			</button>
			<div class="menu-wrap">
				<button type="button" class="t-btn" aria-expanded={menuOpen} onclick={() => (menuOpen = !menuOpen)}>Menu</button>
				{#if menuOpen}
					<div class="menu">
						<p>Game {lobbyCode}</p>
						<label><input type="checkbox" checked={t.me.fullControl} onchange={() => t.toggleFullControl()} /> Full control <small>Stop at every step</small></label>
						<label><input type="checkbox" checked={tableMode.value === 'light'} onchange={switchTableMode} /> Light table</label>
						<label>
							Sort hand
							<select bind:value={t.handSort}>
								<option value="none">As drawn</option>
								<option value="cmc">Cost</option>
								<option value="type">Type</option>
								<option value="color">Colour</option>
								<option value="name">Name</option>
							</select>
						</label>
						<p class="keys"><kbd>Space</kbd> main button<br /><kbd>Shift</kbd> <kbd>Space</kbd> end turn<br /><kbd>Esc</kbd> cancel<br />Right-click or hold a card to read it</p>
						<button type="button" class="t-btn" onclick={onUseClassic}>Use the classic table</button>
						<button type="button" class="t-btn" onclick={onLeaveMatch}>Back to the lobby</button>
						{#if gameState.status !== 'finished' && !t.me.lost}
							<button type="button" class="t-btn danger" onclick={() => ((conceding = true), (menuOpen = false))}>Concede</button>
						{/if}
					</div>
				{/if}
			</div>
		</div>
	</header>

	<main>
		{#if t.focused}
			{#key t.focused.playerId}
				<BoardArea {t} player={t.focused} views={t.board.opponentBoardsById[t.focused.playerId] ?? []} />
			{/key}
		{/if}
		<TurnTrack {t} />
		<BoardArea {t} player={t.me} views={t.myViews} mine />
		<StackFloat {t} />
		<ul class="news" aria-live="polite">
			{#each news as n (n.id)}<li><ManaText text={n.text} size={13} /></li>{/each}
		</ul>
		{#if banner > 0}{#key banner}<div class="banner" aria-hidden="true">Your turn</div>{/key}{/if}
	</main>

	{#if t.raised}
		<!-- Takes the tap, so putting a card back never presses what's underneath. -->
		<button type="button" class="putback" aria-label="Put the card back" onclick={() => t.lower()}></button>
	{/if}

	<footer class:raised={t.raised !== null}>
		<div class="self">
			<Plate {t} player={t.me} />
			{#if mana.length > 0}
				<div class="mana" title="Mana ready to spend">
					{#each mana as m}<span title={m.note || undefined}><ManaSymbol symbol={m.symbol} size={17} />{m.amount}{#if m.note}*{/if}</span>{/each}
				</div>
			{/if}
		</div>
		<Hand {t} />
		<Dock {t} />
	</footer>

	{#if t.isMulligan}<Mulligan {t} />{/if}

	<Arrows {t} />

	{#if t.drag?.kind === 'card'}
		{@const d = t.drag}
		<div class="ghost" class:play={d.willPlay} class:aimed={d.overId !== null} style:left="{d.x}px" style:top="{d.y}px" style:width="{Math.max(100, Math.min(160, d.width))}px">
			<CardFace card={d.inst.card} />
			<span>{d.overId ? 'Release to target' : d.willPlay ? 'Release to play' : 'Back to hand'}</span>
		</div>
	{/if}

	{#if t.castChoice}{#key t.castChoice}<CastPanel {t} />{/key}{/if}
	{#if t.modeChoice}{#key t.modeChoice}<ModePanel {t} />{/key}{/if}
	{#if t.xChoice}{#key t.xChoice}<XPanel {t} />{/key}{/if}
	{#if t.abilityMenu}{#key t.abilityMenu.instanceId}<AbilityMenu {t} />{/key}{/if}
	{#if t.panelPrompt}{#key t.panelPrompt.id}<PromptPanel {t} />{/key}{/if}
	{#if t.zonePanel}<ZonePanel {t} />{/if}
	{#if t.targeting?.awaitingDivision}<DividePanel {t} />{/if}
	{#if t.playerPanelId}<PlayerPanel {t} />{/if}
	{#if gameState.status === 'finished'}<EndScreen {t} onLeave={onLeaveMatch} />{/if}
	{#if t.inspected}{#key t.inspected}<InspectPanel {t} />{/key}{/if}
	{#if conceding}
		<Panel title="Concede this game?" onClose={() => (conceding = false)} closeLabel="Keep playing">
			<p class="t-note">You'll be out, and the others play on.</p>
			{#snippet actions()}
				<button type="button" class="t-btn main" onclick={() => ((conceding = false), t.send({ type: 'concede' }))}>Concede</button>
			{/snippet}
		</Panel>
	{/if}
	{#if drawer}<SideDrawer {t} bind:tab={drawerTab} messages={chatMessages} onSend={onSendChat} onClose={() => (drawer = false)} />{/if}
	<Peek {t} />

	{#if error || t.notice}
		{#key error || t.notice?.id}
			<div class="toast" role="status">{plain(error || t.notice?.text)}</div>
		{/key}
	{/if}
</div>

<style>
	.putback {
		position: fixed;
		inset: 0;
		z-index: 45;
		border: 0;
		background: rgba(14, 7, 22, 0.42);
		animation: dim 0.15s;
	}
	@keyframes dim {
		from {
			opacity: 0;
		}
	}
	footer.raised {
		position: relative;
		z-index: 46;
	}
	.gt {
		position: fixed;
		inset: 0;
		z-index: 50;
		display: flex;
		flex-direction: column;
		/* clip, not hidden: focusing a card at the edge must not scroll the table */
		overflow: clip;
		overscroll-behavior: none;
		background:
			radial-gradient(60% 55% at 12% 0%, var(--t-wash-1), transparent 70%),
			radial-gradient(65% 60% at 92% 22%, var(--t-wash-2), transparent 70%),
			radial-gradient(70% 50% at 45% 108%, var(--t-wash-3), transparent 70%),
			linear-gradient(var(--t-bg-2), var(--t-bg));
	}
	.dragging,
	.dragging :global(*) {
		cursor: grabbing !important;
	}
	header {
		display: flex;
		align-items: flex-start;
		gap: 0.8rem;
		flex-shrink: 0;
		padding: 0.55rem 0.9rem 0.2rem;
	}
	.plates {
		display: grid;
		grid-auto-columns: minmax(0, 1fr);
		grid-auto-flow: column;
		flex: 1;
		gap: 0.6rem;
		min-width: 0;
	}
	.tools {
		display: flex;
		gap: 0.4rem;
	}
	.unread {
		padding: 0 0.4rem;
		border-radius: 99px;
		background: var(--t-hot);
		color: #fff;
		font-size: 0.7rem;
	}
	.menu-wrap {
		position: relative;
	}
	.menu {
		position: absolute;
		top: calc(100% + 0.4rem);
		right: 0;
		z-index: 110;
		display: grid;
		gap: 0.5rem;
		width: 16.5rem;
		max-height: calc(100dvh - 5rem);
		overflow-y: auto;
		padding: 0.9rem;
		border: 1px solid var(--t-line);
		border-radius: 20px;
		background: var(--t-solid);
		box-shadow: var(--t-shadow);
	}
	.menu p {
		margin: 0;
		color: var(--t-soft);
		font-size: 0.78rem;
		line-height: 1.75;
	}
	.menu label {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 2.2rem;
		font-size: 0.9rem;
	}
	.menu label small {
		color: var(--t-soft);
	}
	.menu select {
		flex: 1;
		min-width: 0;
	}
	kbd {
		padding: 0.05rem 0.4rem;
		border: 1px solid var(--t-line);
		border-radius: 6px;
		font: 600 0.72rem var(--sans);
	}
	.danger {
		color: var(--t-red) !important;
	}
	main {
		position: relative;
		isolation: isolate;
		display: flex;
		flex: 1;
		flex-direction: column;
		min-height: 0;
	}
	footer {
		position: relative;
		z-index: 40;
		display: flex;
		align-items: stretch;
		gap: 0.8rem;
		flex-shrink: 0;
		height: clamp(9.6rem, 21vh, 12.5rem);
		padding: 0 0.9rem;
	}
	.self {
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		gap: 0.45rem;
		width: 15.5rem;
		flex-shrink: 0;
		padding-bottom: 0.9rem;
	}
	.mana {
		order: -1;
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}
	.mana span {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		padding: 0.1rem 0.5rem;
		border-radius: 99px;
		background: var(--t-raise);
		font-size: 0.84rem;
		font-weight: 700;
	}
	footer :global(.dock) {
		padding-bottom: 0.7rem;
	}
	.ghost {
		position: fixed;
		z-index: 65;
		pointer-events: none;
		transform: translate(-50%, -62%) rotate(-2deg);
		filter: drop-shadow(0 20px 26px rgba(6, 2, 14, 0.65));
		transition: opacity 0.15s;
	}
	.ghost.play :global(.face) {
		box-shadow: 0 0 0 3px var(--t-hot), 0 0 34px var(--t-hot);
	}
	.ghost.aimed {
		opacity: 0.72;
	}
	.ghost span {
		position: absolute;
		top: calc(100% + 0.4rem);
		left: 50%;
		padding: 0.15rem 0.7rem;
		border-radius: 99px;
		background: var(--t-solid);
		font-size: 0.76rem;
		font-weight: 600;
		translate: -50% 0;
		white-space: nowrap;
	}
	.news {
		position: absolute;
		left: 9.3rem;
		top: 0.4rem;
		z-index: 25;
		display: grid;
		justify-items: start;
		gap: 0.25rem;
		max-width: 22rem;
		margin: 0;
		padding: 0;
		list-style: none;
		pointer-events: none;
	}
	.news li {
		padding: 0.25rem 0.8rem;
		border-radius: 14px;
		background: var(--t-solid);
		box-shadow: var(--t-shadow);
		color: var(--t-body);
		font-size: 0.8rem;
		line-height: 1.35;
		animation: rise 0.25s ease-out;
	}
	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(8px);
		}
	}
	.banner {
		position: absolute;
		inset: 0;
		z-index: 35;
		display: grid;
		place-items: center;
		font: 400 clamp(3rem, 9vw, 6.5rem) var(--serif);
		letter-spacing: -0.03em;
		text-shadow: 0 6px 40px var(--t-hot);
		opacity: 0;
		pointer-events: none;
		animation: hello 1.25s ease-out;
	}
	@keyframes hello {
		0% {
			opacity: 0;
			transform: scale(0.9);
		}
		20%,
		60% {
			opacity: 1;
			transform: none;
		}
		100% {
			opacity: 0;
			transform: scale(1.04);
		}
	}
	.toast {
		position: fixed;
		left: 50%;
		bottom: clamp(11rem, 24vh, 14rem);
		z-index: 130;
		max-width: min(30rem, calc(100vw - 2rem));
		padding: 0.6rem 1.2rem;
		border: 1px solid var(--t-hot);
		border-radius: 18px;
		background: var(--t-solid);
		box-shadow: var(--t-shadow);
		font-size: 0.9rem;
		text-align: center;
		translate: -50% 0;
		pointer-events: none;
		animation: rise 0.2s ease-out;
	}
	@media (max-width: 700px) {
		header {
			gap: 0.3rem;
			padding: 0.35rem 0.4rem 0;
		}
		.plates {
			gap: 0.3rem;
		}
		.tools {
			flex-direction: column;
			gap: 0.2rem;
		}
		.tools .t-btn {
			min-height: 1.9rem;
			padding: 0.2rem 0.6rem;
			font-size: 0.74rem;
		}
		.menu .t-btn {
			min-height: 2.7rem;
			font-size: 0.9rem;
		}
		footer {
			flex-wrap: wrap;
			gap: 0;
			height: auto;
			padding: 0 0.3rem env(safe-area-inset-bottom);
		}
		.self {
			flex-direction: row;
			justify-content: space-between;
			align-items: center;
			width: 100%;
			padding: 0.15rem 0.2rem;
		}
		.mana {
			order: 0;
		}
		footer :global(.hand) {
			flex: 1 1 100%;
			order: 2;
			height: 6.6rem;
		}
		footer :global(.dock) {
			order: 3;
			padding-bottom: 0.4rem;
			z-index: 60;
			background: var(--t-solid);
			border-radius: 18px 18px 0 0;
		}
		.news {
			left: 0.5rem;
			top: 2.8rem;
			max-width: 60vw;
		}
		.news li {
			font-size: 0.72rem;
		}
		.toast {
			bottom: 17rem;
		}
	}
	@media (max-height: 520px) and (min-width: 701px) {
		header {
			padding: 0.2rem 0.6rem 0;
		}
		footer {
			height: 5.6rem;
			padding: 0 0.6rem;
		}
		.self {
			width: 11rem;
			padding-bottom: 0.3rem;
		}
		.toast {
			bottom: 7rem;
		}
	}
</style>
