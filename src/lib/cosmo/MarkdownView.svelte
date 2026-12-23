<script lang="ts">
	import { tick } from 'svelte';
	import type { Config } from 'dompurify';

	/** A Markdown file, rendered (default) or as source. Used by the drive preview and share links. */
	let { source }: { source: string } = $props();

	let mode = $state<'preview' | 'source'>('preview');
	let html = $state('');
	let failed = $state(false);
	let root = $state<HTMLElement | null>(null);

	$effect(() => {
		const text = source;
		let stale = false;
		failed = false;
		(async () => {
			try {
				const [{ renderMarkdown, SANITIZE, OWN_NAME }, { default: createPurify }] = await Promise.all([
					import('./markdown'),
					import('dompurify')
				]);
				// Its own instance, so these hooks don't affect the terminal's DOMPurify.
				const purify = createPurify(window);
				purify.addHook('uponSanitizeAttribute', (_node, data) => {
					if ((data.attrName === 'class' || data.attrName === 'id') && !OWN_NAME.test(data.attrValue)) data.keepAttr = false;
				});
				purify.addHook('afterSanitizeAttributes', (node) => {
					if (node.tagName === 'A' && !(node.getAttribute('href') ?? '#').startsWith('#')) {
						node.setAttribute('target', '_blank');
						node.setAttribute('rel', 'noopener noreferrer nofollow');
					}
					if (node.tagName === 'IMG') {
						node.setAttribute('loading', 'lazy');
						node.setAttribute('referrerpolicy', 'no-referrer');
					}
				});
				const clean = purify.sanitize(renderMarkdown(text), SANITIZE as Config) as unknown as string;
				if (!stale) html = clean;
			} catch (err) {
				console.error('[cosmo] markdown preview failed', err);
				if (!stale) failed = true;
			}
		})();
		return () => {
			stale = true;
		};
	});

	type Katex = { render: (tex: string, el: HTMLElement, options: object) => void };
	const KATEX = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min';
	let katexLoad: Promise<Katex | null> | null = null;
	function loadKatex(): Promise<Katex | null> {
		const have = () => (globalThis as { katex?: Katex }).katex ?? null;
		if (have()) return Promise.resolve(have());
		return (katexLoad ??= new Promise((resolve) => {
			const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: `${KATEX}.css`, crossOrigin: 'anonymous' });
			const js = Object.assign(document.createElement('script'), { src: `${KATEX}.js`, crossOrigin: 'anonymous' });
			js.onload = () => resolve(have());
			js.onerror = () => resolve(null);
			document.head.append(css, js);
		}));
	}

	// Math is typeset after sanitizing, from plain text. Without KaTeX (offline) the TeX stays readable.
	$effect(() => {
		if (mode !== 'preview' || !html || !root) return;
		const el = root;
		void (async () => {
			await tick();
			const math = [...el.querySelectorAll<HTMLElement>('.md-math')];
			if (!math.length) return;
			const katex = await loadKatex();
			if (!katex) return;
			for (const m of math) {
				if (!m.isConnected || m.querySelector('.katex')) continue;
				katex.render(m.textContent ?? '', m, { displayMode: m.classList.contains('md-display'), throwOnError: false, trust: false });
			}
		})();
	});
</script>

<div class="md-view">
	<div class="md-modes" role="group" aria-label="View">
		<button type="button" class:active={mode === 'preview'} aria-pressed={mode === 'preview'} onclick={() => (mode = 'preview')}>Preview</button>
		<button type="button" class:active={mode === 'source'} aria-pressed={mode === 'source'} onclick={() => (mode = 'source')}>Source</button>
	</div>
	{#if mode === 'source' || failed}
		<pre class="md-source">{source}</pre>
	{:else if html}
		<article class="md" bind:this={root}>{@html html}</article>
	{:else}
		<p class="md-wait">Loading preview…</p>
	{/if}
</div>

<style>
	.md-view { width: 100%; min-width: 0; }
	.md-modes { display: flex; width: fit-content; gap: 0.15rem; padding: 0.2rem; margin: 0 0 0.9rem auto; border-radius: 999px; background: var(--mp-bg-subtle); }
	.md-modes button { border: 0; background: none; cursor: pointer; font: 600 0.76rem var(--ui-font); color: var(--mp-text-muted); padding: 0.35rem 0.8rem; border-radius: 999px; }
	.md-modes button.active { background: var(--mp-bg-elevated); color: var(--mp-text); }
	.md-wait { color: var(--mp-text-muted); font-size: 0.85rem; text-align: center; }
	.md-source { width: 100%; box-sizing: border-box; margin: 0; padding: 0.9rem; background: var(--mp-bg); border: 1px solid var(--mp-border); border-radius: var(--r-sm); font-family: var(--mono-font); font-size: 0.8rem; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }

	.md { max-width: 46rem; margin: 0 auto; color: var(--mp-text-body); font-family: var(--ui-font); font-size: 0.95rem; line-height: 1.62; overflow-wrap: anywhere; }
	.md :global(:first-child) { margin-top: 0; }
	.md :global(h1), .md :global(h2), .md :global(h3), .md :global(h4), .md :global(h5), .md :global(h6) { color: var(--mp-text); font-family: var(--ui-font); font-weight: 650; line-height: 1.25; margin: 1.6em 0 0.5em; letter-spacing: -0.01em; }
	.md :global(h1) { font-size: 1.65rem; }
	.md :global(h2) { font-size: 1.25rem; padding-bottom: 0.3em; border-bottom: 1px solid var(--mp-border); }
	.md :global(h3) { font-size: 1.05rem; }
	.md :global(h4), .md :global(h5), .md :global(h6) { font-size: 0.95rem; }
	.md :global(p), .md :global(ul), .md :global(ol), .md :global(blockquote), .md :global(pre), .md :global(.md-table), .md :global(details) { margin: 0 0 0.9em; }
	.md :global(ul), .md :global(ol) { padding-left: 1.5em; }
	.md :global(ul) { list-style: disc; }
	.md :global(ol) { list-style: decimal; }
	.md :global(li) { margin: 0.25em 0; }
	.md :global(li > ul), .md :global(li > ol) { margin: 0.25em 0; }
	.md :global(li.md-task) { list-style: none; position: relative; }
	.md :global(.md-box) { position: absolute; left: -1.5em; top: 0.27em; width: 1.05em; height: 1.05em; box-sizing: border-box; border: 1.5px solid var(--mp-text-muted); border-radius: 4px; display: grid; place-items: center; font-size: 0.95em; line-height: 1; }
	.md :global(.md-box::after) { font-size: 0.75em; font-weight: 800; }
	.md :global(.md-done) { background: var(--mp-green); border-color: var(--mp-green); color: var(--mp-bg-elevated); }
	.md :global(.md-done::after) { content: '✓'; }
	.md :global(.md-doing) { border-color: var(--mp-accent); color: var(--mp-accent); }
	.md :global(.md-doing::after) { content: '~'; }
	.md :global(.md-flag) { background: var(--mp-accent); border-color: var(--mp-accent); color: var(--mp-bg-elevated); }
	.md :global(.md-flag::after) { content: '!'; }
	.md :global(a) { color: var(--mp-accent); text-decoration: underline; text-underline-offset: 2px; }
	.md :global(a:not([href])) { color: inherit; text-decoration: none; }
	.md :global(blockquote) { padding: 0.1em 0 0.1em 1em; border-left: 3px solid var(--mp-border-strong); color: var(--mp-text-muted); }
	.md :global(code) { font-family: var(--mono-font); font-size: 0.86em; padding: 0.12em 0.35em; border-radius: 5px; background: var(--mp-bg-subtle); }
	.md :global(pre) { width: auto; max-height: none; padding: 0.85rem 1rem; overflow-x: auto; background: var(--mp-bg); border: 1px solid var(--mp-border); border-radius: var(--r-sm); font-family: var(--mono-font); font-size: 0.8rem; line-height: 1.5; overflow-wrap: normal; }
	.md :global(pre code) { padding: 0; background: none; font-size: inherit; }
	.md :global(.md-table) { overflow-x: auto; }
	.md :global(table) { border-collapse: collapse; font-size: 0.88em; overflow-wrap: normal; }
	.md :global(th), .md :global(td) { padding: 0.45em 0.7em; border: 1px solid var(--mp-border); text-align: left; vertical-align: top; min-width: 5.5em; }
	.md :global(th) { color: var(--mp-text); background: var(--mp-bg-subtle); font-weight: 600; }
	.md :global([align='center']) { text-align: center; }
	.md :global([align='right']) { text-align: right; }
	.md :global(img) { max-width: 100%; height: auto; border-radius: var(--r-sm); }
	.md :global(.md-noimg) { color: var(--mp-text-muted); font-style: italic; }
	.md :global(hr) { border: 0; border-top: 1px solid var(--mp-border); margin: 1.6em 0; }
	.md :global(summary) { cursor: pointer; }
	.md :global(.md-front) { font-size: 0.85rem; color: var(--mp-text-muted); }
	.md :global(.md-display) { overflow-x: auto; overflow-y: hidden; margin: 0 0 0.9em; }
</style>
