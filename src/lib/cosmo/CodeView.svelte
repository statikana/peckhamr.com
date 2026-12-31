<script lang="ts">
	import { languageOf } from './rig/fileTypes';

	/** Text as it is, with colors when it's code. The plain text shows first, and stays if coloring fails. */
	let { name, text, full = false }: { name: string; text: string; full?: boolean } = $props();

	/** Longer than this, coloring would hold up the page. */
	const MOST = 300_000;

	const source = $derived(text);
	const language = $derived(text.length <= MOST ? languageOf(name) : null);
	let html = $state('');

	$effect(() => {
		const [code, as] = [source, language];
		html = '';
		if (!as) return;
		let stale = false;
		(async () => {
			const [{ highlight }, { default: createPurify }] = await Promise.all([import('./highlight'), import('dompurify')]);
			const clean = createPurify(window).sanitize(await highlight(code, as), { ALLOWED_TAGS: ['span'], ALLOWED_ATTR: ['class'], ALLOW_DATA_ATTR: false });
			if (!stale) html = clean;
		})().catch((err) => console.error('[cosmo] coloring failed', err));
		return () => {
			stale = true;
		};
	});
</script>

<pre class:full>{#if html}{@html html}{:else}{text}{/if}</pre>

<style>
	pre { margin: 0; font: 0.76rem/1.55 var(--mono-font); color: var(--mp-text-body); white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4; }
	pre.full { font-size: 0.85rem; }
	/* Monokai Pro's way: keywords red, names green, types and builtins cyan, strings yellow, numbers purple, parameters orange. */
	pre :global(:is(.hljs-comment, .hljs-quote)) { color: var(--mp-text-muted); font-style: italic; }
	pre :global(:is(.hljs-keyword, .hljs-operator, .hljs-selector-tag, .hljs-name, .hljs-deletion)) { color: var(--mp-red); }
	pre :global(:is(.hljs-title, .hljs-section, .hljs-selector-class, .hljs-selector-id, .hljs-addition)) { color: var(--mp-green); }
	pre :global(:is(.hljs-type, .hljs-built_in, .hljs-attr, .hljs-attribute, .hljs-property, .hljs-meta, .hljs-title.class_)) { color: var(--mp-cyan); }
	pre :global(:is(.hljs-string, .hljs-regexp, .hljs-link)) { color: var(--mp-yellow); }
	pre :global(:is(.hljs-number, .hljs-literal, .hljs-symbol, .hljs-bullet)) { color: var(--mp-purple); }
	pre :global(:is(.hljs-params, .hljs-variable, .hljs-template-variable)) { color: var(--mp-orange); }
	pre :global(.hljs-subst) { color: var(--mp-text-body); }
</style>
