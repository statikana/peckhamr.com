<script lang="ts">
	/** Shell for anything too big for the board. It can always be put aside to look at the table. */
	import type { Snippet } from 'svelte';
	import { plain } from './text.ts';

	let {
		title,
		wide = false,
		overTable = true,
		onClose,
		closeLabel = 'Close',
		children,
		actions
	}: {
		title: string;
		wide?: boolean;
		/** Off outside a game, where there's no table behind to look at. */
		overTable?: boolean;
		onClose?: () => void;
		closeLabel?: string;
		children: Snippet;
		actions?: Snippet;
	} = $props();

	let aside = $state(false);
	let box = $state<HTMLElement | null>(null);

	$effect(() => {
		if (!box) return;
		const before = document.activeElement as HTMLElement | null;
		box.focus({ preventScroll: true });
		return () => before?.isConnected && before.focus({ preventScroll: true });
	});
</script>

<svelte:window
	onkeydown={(e) => {
		// The table has its own Escape handling.
		if (!overTable && e.key === 'Escape' && onClose) onClose();
	}}
/>

{#if aside}
	<button type="button" class="back t-btn main" onclick={() => (aside = false)}>Back to: {plain(title)}</button>
{:else}
	<div
		class="veil"
		role="presentation"
		onclick={(e) => {
			if (e.target === e.currentTarget && onClose) onClose();
		}}
	>
		<div class="panel" class:wide role="dialog" aria-modal="true" aria-label={plain(title)} tabindex="-1" bind:this={box}>
			<header>
				<h2>{plain(title)}</h2>
				{#if overTable}
					<button type="button" class="t-btn quiet" onclick={() => (aside = true)}>See the table</button>
				{/if}
			</header>
			<div class="body">{@render children()}</div>
			{#if actions || onClose}
				<footer>
					{#if onClose}<button type="button" class="t-btn" onclick={onClose}>{closeLabel}</button>{/if}
					{@render actions?.()}
				</footer>
			{/if}
		</div>
	</div>
{/if}

<style>
	.veil {
		position: fixed;
		inset: 0;
		z-index: 100;
		display: grid;
		place-items: center;
		padding: 1rem;
		background: rgba(14, 7, 22, 0.55);
		animation: fade 0.15s;
	}
	@keyframes fade {
		from {
			opacity: 0;
		}
	}
	.panel {
		display: flex;
		flex-direction: column;
		width: min(30rem, 100%);
		max-height: min(46rem, calc(100dvh - 2rem));
		border: 1px solid var(--t-line);
		border-radius: 24px;
		background: var(--t-solid);
		box-shadow: 0 30px 80px -20px rgba(6, 2, 14, 0.85);
		outline: none;
	}
	.panel.wide {
		width: min(64rem, 100%);
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		padding: 1rem 0.9rem 0.6rem 1.3rem;
	}
	h2 {
		margin: 0;
		font: 400 1.65rem/1.1 var(--serif);
		letter-spacing: -0.01em;
	}
	header .t-btn {
		flex-shrink: 0;
	}
	.body {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
		min-height: 0;
		overflow-y: auto;
		padding: 0.3rem 1.3rem 1rem;
	}
	footer {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 0.5rem;
		padding: 0.8rem 1.3rem 1.1rem;
		border-top: 1px solid var(--t-line);
	}
	.back {
		position: fixed;
		top: 5.2rem;
		left: 50%;
		z-index: 100;
		translate: -50% 0;
		box-shadow: var(--t-shadow);
	}
	@media (max-width: 700px) {
		.veil {
			place-items: end stretch;
			padding: 0;
		}
		.panel,
		.panel.wide {
			width: 100%;
			max-height: 88dvh;
			border-radius: 24px 24px 0 0;
		}
		footer {
			padding-bottom: calc(1rem + env(safe-area-inset-bottom));
		}
		footer .t-btn,
		footer :global(.t-btn) {
			flex: 1;
			min-height: 2.9rem;
		}
	}
</style>
