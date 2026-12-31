<script lang="ts">
	/** The tools for marking up, with their color and thickness, and what can be done with what's selected. */
	import { untrack } from 'svelte';
	import { COLORS, SIZES, type Way } from '../markup/shapes.ts';
	import Icon from './Icon.svelte';
	import { markingOf, TOOLS, type Tool } from './marking.svelte.ts';
	import type { Part } from './parts.ts';

	let { part }: { part: Part } = $props();
	const marks = untrack(() => markingOf(part));
	const WAYS: Record<Way, string> = { solid: 'Solid', blocks: 'Blocks', blur: 'Blur' };
	const way = $derived(marks.kind === 'cover' ? (marks.selected?.kind === 'cover' ? marks.selected.way : marks.way) : null);
	const colored = $derived(marks.kind && (!way || way === 'solid'));
	const others = $derived(!Object.values(COLORS).includes(marks.look.color));
	const says = $derived(
		way && way !== 'solid' ? 'Blurred text can sometimes be read back. Solid can’t.'
		: marks.typing ? 'Enter starts a new line. A tap beside it is enough to be done.'
		: marks.selected?.kind === 'text' ? 'Tap it again to change the words.'
		: marks.selected ? 'Drag it, or its handles. A tap beside it lets go.'
		: TOOLS[marks.tool].does
	);

	/** A click on a color leaves the cursor in the text that's being typed. */
	function stay(node: HTMLElement) {
		const on = (e: MouseEvent) => marks.typing && !(e.target as HTMLElement).closest('.tools, input') && e.preventDefault();
		node.addEventListener('mousedown', on);
		return () => node.removeEventListener('mousedown', on);
	}
</script>

<div class="marks" role="group" aria-label="Marking up" {@attach stay}>
	<div class="tools" role="radiogroup" aria-label="Tools">
		{#each Object.entries(TOOLS) as [tool, t] (tool)}<button type="button" class="s-icon" role="radio" aria-checked={marks.tool === tool} aria-label={t.name} title="{t.name} ({t.key.toUpperCase()})" onclick={() => marks.use(tool as Tool)}><Icon path={t.icon} size={22} /></button>{/each}
	</div>
	{#if colored}
		<div class="colors" role="radiogroup" aria-label="Color">
			{#each Object.entries(COLORS) as [name, hex] (hex)}<button type="button" class="color" role="radio" style:--it={hex} aria-checked={marks.look.color === hex} aria-label={name} title={name} onclick={() => marks.set({ color: hex })}></button>{/each}
			<label class="color other" class:on={others} style:--it={others ? marks.look.color : null} title="Another color"><input type="color" aria-label="Another color" value={marks.look.color} oninput={(e) => marks.set({ color: e.currentTarget.value }, true)} onchange={(e) => marks.set({ color: e.currentTarget.value })} /></label>
		</div>
	{:else if way}{@render sizes('Strength')}{/if}
	<div class="last">
		{#if way}
			<div class="s-row" role="radiogroup" aria-label="How it’s covered">
				{#each Object.entries(WAYS) as [w, name] (w)}<button type="button" class="s-chip" role="radio" aria-checked={way === w} onclick={() => marks.setWay(w as Way)}>{name}</button>{/each}
			</div>
		{:else if marks.kind}{@render sizes(marks.kind === 'text' || marks.kind === 'dot' ? 'Size' : 'Thickness')}{/if}
		{#if marks.selected && !marks.typing}
			<div class="do">
				<button type="button" class="s-icon" aria-label="Copy it" title="Copy it (Ctrl D)" onclick={() => marks.copy()}><Icon name="copy" /></button>
				<button type="button" class="s-icon" aria-label="To the front" title="To the front" disabled={marks.at === marks.kept.length - 1} onclick={() => marks.front()}><Icon name="front" /></button>
				<button type="button" class="s-icon" aria-label="Take it out" title="Take it out (Delete)" onclick={() => marks.remove()}><Icon name="bin" /></button>
			</div>
		{:else if marks.typing}<button type="button" class="s-chip done" onclick={() => marks.letGo()}>Done</button>{/if}
	</div>
	<p class="s-note">{says}</p>
</div>

{#snippet sizes(what: string)}
	<div class="sizes" role="radiogroup" aria-label={what}>
		{#each Object.entries(SIZES) as [name, size], i (name)}
			<button type="button" class="s-icon" role="radio" aria-checked={marks.look.size === size} aria-label={name} title={name} onclick={() => marks.set({ size })}>
				{#if marks.kind === 'text'}<b style:font-size="{12 + i * 5}px">A</b>{:else}<span class="thick" style:--thick="{4 + i * 5}px"></span>{/if}
			</button>
		{/each}
	</div>
{/snippet}

<style>
	.marks { display: grid; gap: 0.35rem; }
	.tools { display: grid; grid-template-columns: repeat(5, minmax(44px, 1fr)); gap: 2px; padding: 3px; border-radius: 14px; background: var(--mp-bg-subtle); }
	.tools .s-icon { width: auto; color: var(--mp-text); }
	.marks .s-icon[aria-checked='true']:is(:hover, :not(:hover)) { background: var(--mp-text); color: var(--mp-bg); }
	.colors { display: flex; justify-content: space-between; max-width: 26rem; margin: 0 -5px; }
	/* 28 to look at, 44 to touch, or as much as fits. */
	.color { position: relative; box-sizing: border-box; flex: 0 1 44px; height: 44px; padding: 0; border: 0; background: none; cursor: pointer; }
	.color::before { content: ''; position: absolute; inset: 0; margin: auto; width: 28px; height: 28px; border-radius: 50%; background: var(--it, conic-gradient(#e5342b, #ffd60a, #2a9d4a, #1f75e0, #8e44d6, #e5342b)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--mp-text) 30%, transparent); }
	.color:is([aria-checked='true'], .on)::after { content: ''; position: absolute; inset: 0; margin: auto; width: 35px; height: 35px; box-sizing: border-box; border: 2px solid var(--mp-text); border-radius: 50%; }
	.other input { position: absolute; inset: 0; z-index: 1; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
	.other:focus-within { outline: 2px solid var(--mp-cyan); border-radius: 12px; }
	.last { display: flex; align-items: center; justify-content: space-between; min-height: 44px; }
	.sizes, .do { display: flex; }
	.do { margin-left: auto; }
	.done { margin-left: auto; }
	.thick { width: 26px; height: var(--thick); border-radius: 999px; background: currentColor; }
	b { font-weight: 700; line-height: 1; }
</style>
