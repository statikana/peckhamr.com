<script lang="ts">
	import CodeView from './CodeView.svelte';
	import MarkdownView from './MarkdownView.svelte';
	import ViewModes from './ViewModes.svelte';
	import { extOf } from './rig/fileTypes';

	/** A text file's contents: Markdown, a table, a JSON tree, or code with colors. In previews, full screen and on share links. */
	let {
		name,
		text,
		src,
		markdown = false,
		cut = false,
		full = false
	}: {
		name: string;
		text: string;
		/** Where it's from: what's chosen for a plot is remembered by it. */
		src: string;
		markdown?: boolean;
		/** The file goes on after this text. */
		cut?: boolean;
		full?: boolean;
	} = $props();

	let mode = $state<'table' | 'plot' | 'tree' | 'source'>('table');
	const ext = $derived(extOf(name));
	const shape = $derived(ext === 'csv' || ext === 'tsv' ? 'table' : ext === 'json' && !cut ? 'tree' : null);
	// Copies: FileContent.svelte says why.
	const source = $derived(text);
	const file = $derived(name);
	const half = $derived(cut);

	// What they need is read before the first await, so a change is noticed.
	async function table() {
		const [t, n, h] = [source, file, half];
		const [{ parseTable }, { default: TableView }] = await Promise.all([import('./table'), import('./TableView.svelte')]);
		return { table: parseTable(t, n, h), TableView };
	}
	async function tree() {
		const t = source;
		const [{ jsonTree }, { default: JsonView }] = await Promise.all([import('./jsonTree'), import('./JsonView.svelte')]);
		return { root: jsonTree(t), JsonView };
	}
</script>

{#snippet code()}<CodeView {name} {text} {full} />{/snippet}

{#if markdown}
	<MarkdownView source={text} />
{:else if shape === 'table'}
	{#await table() then { table, TableView }}
		{#if table.columns}
			<ViewModes bind:mode={() => (mode === 'tree' ? 'table' : mode), (m) => (mode = m)} options={['table', 'plot', 'source']} />
			{#if mode === 'source'}{@render code()}{:else if mode === 'plot'}
				{#await import('./plot/Plot.svelte') then { default: Plot }}
					{#key table}<Plot {table} {name} {src} cut={half} {full} />{/key}
				{:catch}<p>The plot didn’t load. Check the connection and open the file again.</p>{/await}
			{:else}<TableView {table} {full} />{/if}
		{:else}{@render code()}{/if}
	{:catch}{@render code()}{/await}
{:else if shape === 'tree'}
	{#await tree() then { root, JsonView }}
		{#if root?.children.length}
			<ViewModes bind:mode={() => (mode === 'source' ? 'source' : 'tree'), (m) => (mode = m)} options={['tree', 'source']} />
			{#if mode === 'source'}{@render code()}{:else}<div class="tree" class:full><JsonView node={root} open /></div>{/if}
		{:else}{@render code()}{/if}
	{:catch}{@render code()}{/await}
{:else}
	{@render code()}
{/if}

<style>
	p { font: 0.86rem/1.5 var(--ui-font); color: var(--mp-text-muted); }
	.tree { font: 0.76rem/1.6 var(--mono-font); color: var(--mp-text-body); overflow-wrap: anywhere; }
	.tree.full { font-size: 0.85rem; }
</style>
