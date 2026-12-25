<script lang="ts">
	import type { Snippet } from 'svelte';
	import ThemeToggle from '../home/ThemeToggle.svelte';
	import ToolsButton from './ToolsButton.svelte';

	/**
	 * The header of every page: "RP." home mark, a serif page title,
	 * the page's own controls (children), then the tools button and the theme toggle.
	 */
	let {
		title = '',
		accent = '',
		children,
		sticky = false,
		flush = false
	}: {
		/** Page name, rendered in the serif face. Pages to read have their own heading instead. */
		title?: string;
		/** Optional colored italic word after the title (e.g. "studio"). */
		accent?: string;
		children?: Snippet;
		sticky?: boolean;
		/** Full-bleed apps (notes, courses): no max-width, tighter padding. */
		flush?: boolean;
	} = $props();
</script>

<header class="site-bar" class:sticky class:flush>
	<div class="sb-id">
		<a class="b-mark" href="/" aria-label="Back to peckhamr.com">RP<span>.</span></a>
		{#if title}
			<span class="sb-sep" aria-hidden="true"></span>
			<span class="sb-title">{title}{#if accent}&nbsp;<em class="b-grad">{accent}</em>{/if}</span>
		{/if}
	</div>
	{#if children}
		<div class="sb-actions">{@render children()}</div>
	{/if}
	<div class="sb-tools">
		<ToolsButton class="sb-btn" />
		<ThemeToggle compact class="sb-btn" />
	</div>
</header>

<style>
	.site-bar {
		box-sizing: border-box;
		width: 100%;
		display: flex;
		align-items: center;
		gap: 0.75rem 1rem;
		flex-wrap: wrap;
		max-width: 80rem;
		margin: 0 auto;
		padding: 1rem var(--gutter);
		font-family: var(--sans);
		color: var(--ink);
	}
	.site-bar.flush {
		max-width: none;
		padding: 0.6rem 1rem;
	}
	.site-bar.sticky {
		position: sticky;
		top: 0;
		z-index: 20;
		background: color-mix(in srgb, var(--b-bg) 88%, transparent);
	}
	.sb-id {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-width: 0;
	}
	.sb-sep {
		width: 1px;
		height: 1.4rem;
		background: var(--line);
	}
	.sb-title {
		margin: 0;
		font-family: var(--serif);
		font-weight: 400;
		font-size: 1.65rem;
		line-height: 1;
		letter-spacing: -0.01em;
		white-space: nowrap;
	}
	.flush .sb-title {
		font-size: 1.45rem;
	}
	.sb-actions {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
		margin-left: auto;
		min-width: 0;
	}
	.sb-tools {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		color: var(--ink);
	}
	.site-bar:not(:has(.sb-actions)) .sb-tools {
		margin-left: auto;
	}
	.sb-tools :global(.sb-btn) {
		font: 600 0.76rem var(--sans);
		color: var(--ink);
		background: var(--card);
		border: none;
		border-radius: 999px;
		padding: 0.45rem 0.75rem;
		cursor: pointer;
		opacity: 1;
	}
	.sb-tools :global(.sb-btn:hover) {
		background: var(--t2);
	}
	/* Big enough for a thumb. */
	@media (pointer: coarse) {
		.sb-tools :global(.sb-btn) {
			min-width: 2.6rem;
			min-height: 2.6rem;
			justify-content: center;
		}
	}
	@media (max-width: 640px) {
		.sb-actions {
			order: 3;
			width: 100%;
			margin-left: 0;
		}
		.sb-tools {
			margin-left: auto;
		}
	}
</style>
