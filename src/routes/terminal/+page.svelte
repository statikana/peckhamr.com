<script lang="ts">
	import Terminal from '../../lib/home/Terminal.svelte';
	import SiteBar from '../../lib/bloom/SiteBar.svelte';
</script>

<SiteBar title="Terminal" accent="just for fun" />

<main class="term-page">
	<p class="hint">Type <code>help</code> to see commands, or <code>whois</code> to learn about me.</p>
	<section class="window b-card" aria-label="Interactive terminal">
		<div class="chrome">
			<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>
			<span class="prompt">guest@peckhamr.com:~</span>
			<span class="spacer"></span>
		</div>
		<div class="screen">
			<Terminal />
		</div>
	</section>
</main>

<style>
	.term-page {
		max-width: 64rem;
		margin: 0 auto;
		padding: 0.5rem var(--gutter) 4rem;
	}
	.hint {
		margin: 0.5rem 0 1rem;
		color: var(--soft);
		font-size: 0.95rem;
	}
	.hint code {
		font-family: var(--mono-font);
		font-size: 0.85em;
		padding: 0.1rem 0.4rem;
		border-radius: 6px;
		background: var(--t2);
		color: var(--ink);
	}
	.window {
		overflow: hidden;
		background: var(--card-solid);
		box-shadow: 0 30px 70px -40px rgba(45, 42, 46, 0.55);
	}
	.chrome {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.8rem 1.1rem;
		border-bottom: 1px solid var(--line);
		background: var(--t2);
	}
	.dots {
		display: inline-flex;
		gap: 0.4rem;
	}
	.dots i {
		width: 0.7rem;
		height: 0.7rem;
		border-radius: 50%;
		background: #ff6b8b;
	}
	.dots i:nth-child(2) {
		background: #ffc861;
	}
	.dots i:nth-child(3) {
		background: #5fd394;
	}
	.prompt {
		font-family: var(--mono-font);
		font-size: 0.78rem;
		color: var(--soft);
	}
	.spacer {
		flex: 1;
	}
	.screen {
		min-height: min(70vh, 38rem);
		max-height: 75vh;
		overflow-y: auto;
		padding: 1.25rem clamp(1rem, 3vw, 1.75rem);
		scrollbar-width: thin;
	}
</style>
