<script lang="ts">
	import type { Snippet } from 'svelte';
	import ThemeToggle from '../ThemeToggle.svelte';
	import ToolsButton from '../../bloom/ToolsButton.svelte';
	import { profile, socials } from '../content';
	let {
		children,
		header = true,
		footer = true
	}: { children: Snippet; header?: boolean; footer?: boolean } = $props();
</script>

<div class="bloom-shell">
	<div class="bloom-content">
		{#if header}
			<header class="b-top">
				<a class="b-mark" href="/" aria-label="Home">RP<span>.</span></a>
				<nav aria-label="Sections">
					<a href="#work">Work</a>
					<a href="#experience">Experience</a>
					<a href={profile.resume}>Résumé</a>
					<a href="mailto:{profile.email}">Contact</a>
				</nav>
				<div class="b-top-actions">
					<ToolsButton class="b-icon-btn" />
					<ThemeToggle compact class="b-icon-btn" />
				</div>
			</header>
		{/if}

		{@render children()}

		{#if footer}
			<footer class="b-outro">
				<p class="b-outro-kicker">Have a project, role, or drone that needs software?</p>
				<a class="b-outro-mail" href="mailto:{profile.email}">Let's talk<span aria-hidden="true">↗</span></a>
				<div class="b-outro-row">
					<span>{profile.location}</span>
					<span class="b-socials">
						{#each socials as l (l.href)}
							<a href={l.href} target="_blank" rel="noopener">{l.label}</a>
						{/each}
						<a href="/terminal">Terminal</a>
					</span>
				</div>
			</footer>
		{/if}
	</div>
</div>

<style>
	/* Tokens, atoms (.b-btn, .b-card …), fonts and background are global:
	   see src/lib/bloom/bloom.css and src/routes/+layout.svelte. */
	.bloom-shell {
		position: relative;
		min-height: 100vh;
		font-family: var(--sans);
		color: var(--ink);
	}
	.bloom-content {
		position: relative;
		z-index: 1;
		max-width: 80rem;
		margin: 0 auto;
		padding: 0 var(--gutter) 6rem;
	}

	/* ---------------- Top bar ---------------- */
	.b-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		padding: 1.25rem 0;
	}
	.b-mark {
		font-family: var(--serif);
		font-size: 1.8rem;
		line-height: 1;
		color: var(--ink);
	}
	.b-mark span {
		color: var(--hot);
	}
	nav {
		display: flex;
		gap: 0.25rem;
		padding: 0.3rem;
		border-radius: 999px;
		background: var(--card);
	}
	nav a {
		padding: 0.4rem 0.9rem;
		border-radius: 999px;
		font-size: 0.9rem;
		color: var(--ink);
		transition: background-color 0.2s ease;
	}
	nav a:hover {
		background: var(--t2);
	}
	.b-top-actions {
		display: flex;
		gap: 0.4rem;
		color: var(--ink);
	}
	.b-top-actions :global(.b-icon-btn) {
		font: 600 0.74rem var(--sans);
		color: var(--ink);
		background: var(--card);
		border: none;
		border-radius: 999px;
		padding: 0.45rem 0.7rem;
		cursor: pointer;
		opacity: 1;
	}
	.b-top-actions :global(.b-icon-btn:hover) {
		background: var(--t2);
	}
	/* Big enough for a thumb. */
	@media (pointer: coarse) {
		.b-top-actions :global(.b-icon-btn) {
			min-width: 2.6rem;
			min-height: 2.6rem;
			justify-content: center;
		}
	}

	/* ---------------- Outro ---------------- */
	.b-outro {
		margin-top: clamp(5rem, 11vw, 8rem);
		padding-top: 3rem;
		border-top: 1px solid var(--line);
	}
	.b-outro-kicker {
		margin: 0;
		color: var(--soft);
		font-size: 1.05rem;
	}
	.b-outro-mail {
		display: inline-flex;
		align-items: flex-start;
		gap: 0.5rem;
		margin: 0.5rem 0 2.5rem;
		font-family: var(--serif);
		font-style: italic;
		font-size: clamp(3.5rem, 12vw, 9rem);
		line-height: 1;
		letter-spacing: -0.03em;
		background: var(--grad);
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
		padding-right: 0.1em;
	}
	.b-outro-mail span {
		font-size: 0.4em;
		transition: transform 0.25s ease;
	}
	.b-outro-mail:hover span {
		transform: translate(6px, -6px);
	}
	.b-outro-row {
		display: flex;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 1rem;
		font-size: 0.9rem;
		color: var(--soft);
	}
	.b-socials {
		display: flex;
		flex-wrap: wrap;
		gap: 1.25rem;
	}
	.b-socials a {
		color: var(--ink);
	}
	.b-socials a:hover {
		color: var(--hot);
	}

	@media (max-width: 720px) {
		nav {
			display: none;
		}
	}
</style>
