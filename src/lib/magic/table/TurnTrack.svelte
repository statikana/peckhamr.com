<script lang="ts">
	/** Whose turn it is and where in the turn. Click a step to always stop there. */
	import type { TableController } from './tableController.svelte.ts';
	import { stepName, TURN_TRACK } from './turnFlow.ts';

	let { t }: { t: TableController } = $props();

	const at = $derived(TURN_TRACK.findIndex((s) => s.phases.includes(t.gs.phase)));
</script>

<div class="track" class:yours={t.isMyTurn}>
	<span class="whose">{t.isMyTurn ? 'Your turn' : `${t.playerName(t.active?.playerId)}'s turn`}</span>
	<ol>
		{#each TURN_TRACK as s, i (s.stop)}
			{@const stop = t.me.stopPhases.includes(s.stop)}
			<li class:now={i === at} class:past={i < at}>
				<button
					type="button"
					class:stop
					aria-pressed={stop}
					aria-current={i === at ? 'step' : undefined}
					title={stop ? `Always stopping at ${stepName(s.stop).toLowerCase()}. Click to turn off.` : `Click to always stop at ${stepName(s.stop).toLowerCase()}`}
					onclick={() => t.send({ type: 'toggle_stop_phase', phase: s.stop })}
				>
					{s.label}
				</button>
			</li>
		{/each}
	</ol>
	<span class="now-small">{TURN_TRACK[at]?.label ?? ''}</span>
	<span class="n">Turn {t.gs.turnNumber}{#if t.board.dayNight}, {t.board.dayNight}{/if}</span>
</div>

<style>
	.track {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 1rem;
		height: 1.9rem;
		flex-shrink: 0;
		color: var(--t-soft);
		font-size: 0.76rem;
	}
	.track::before {
		content: '';
		position: absolute;
		inset: 50% 1rem auto;
		z-index: -1;
		height: 1px;
		background: linear-gradient(90deg, transparent, var(--t-line) 20%, var(--t-line) 80%, transparent);
	}
	.whose {
		color: var(--t-ink);
		font: 400 1.15rem var(--serif);
		white-space: nowrap;
	}
	.yours .whose {
		color: var(--t-hot);
	}
	ol {
		display: flex;
		margin: 0;
		padding: 0.12rem;
		border: 1px solid var(--t-line);
		border-radius: 99px;
		background: var(--t-solid);
		list-style: none;
	}
	li button {
		position: relative;
		padding: 0.16rem 0.7rem;
		border: 0;
		border-radius: 99px;
		background: none;
		color: var(--t-soft);
		font-size: 0.74rem;
		font-weight: 600;
		cursor: pointer;
	}
	li button:hover {
		color: var(--t-ink);
	}
	li.past button {
		opacity: 0.6;
	}
	li.now button {
		background: var(--t-raise);
		color: var(--t-ink);
	}
	.yours li.now button {
		background: var(--t-grad);
		color: #fff;
	}
	button.stop::after {
		content: '';
		position: absolute;
		left: 50%;
		bottom: -5px;
		width: 7px;
		height: 7px;
		margin-left: -3.5px;
		border-radius: 50%;
		background: var(--t-gold);
	}
	.now-small {
		display: none;
	}
	@media (max-width: 700px), (max-height: 520px) {
		.track {
			gap: 0.6rem;
			height: 1.4rem;
		}
		ol {
			display: none;
		}
		.now-small {
			display: inline;
			padding: 0 0.6rem;
			border-radius: 99px;
			background: var(--t-raise);
			color: var(--t-ink);
			font-weight: 600;
		}
		.whose {
			font-size: 1rem;
		}
	}
</style>
