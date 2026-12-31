<script lang="ts">
	/** Stacks to use again, and this one to keep or to send. */
	import type { Action } from '../action.ts';
	import type { Editor } from '../editor.svelte.ts';
	import { kept, START, toHash, type Kept } from '../kept.svelte.ts';
	import { readSteps, type Stack } from '../stack.ts';
	import Icon from './Icon.svelte';

	let { editor, actions, onclose }: { editor: Editor; actions: Map<string, Action>; onclose: () => void } = $props();
	const shelf = kept();
	let box = $state<HTMLDialogElement>();
	let name = $state('');
	let said = $state('');
	$effect(() => box!.showModal());

	/** One for a video says nothing to a picture. */
	const fits = (k: Kept) => ((k.stack as Stack).steps as unknown[]).length === readSteps(k.stack, actions)?.length;
	const says = (k: Kept) => readSteps(k.stack, actions)!.map((s) => actions.get(s.do)!.says(s.values)).join(', ');
	function use(k: Kept) {
		editor.replace(readSteps(k.stack, actions)!);
		// Where the page lies is different every time.
		const corners = editor.steps.find((s) => s.do === 'straighten');
		if (corners) editor.open = corners.id;
		box?.close();
	}
	function keep() {
		if (!name.trim()) return;
		said = shelf.keep(name.trim(), editor.steps) ? 'Kept in this browser' : 'This browser won’t keep anything';
		name = '';
	}
	async function link() {
		try {
			await navigator.clipboard.writeText(`${location.origin}/studio/${toHash(editor.steps)}`);
			said = 'Copied. It has the steps in it, not the file';
		} catch {
			said = 'This browser wouldn’t copy it';
		}
	}
</script>

{#snippet one(k: Kept, mine: boolean)}
	<li>
		<button type="button" class="use" onclick={() => use(k)}><b>{k.name}</b><small>{says(k)}</small></button>
		{#if mine}<button type="button" class="s-icon" aria-label="Forget {k.name}" onclick={() => shelf.drop(k.name)}><Icon name="close" /></button>{/if}
	</li>
{/snippet}

<dialog class="stack" aria-label="Stacks" bind:this={box} {onclose} onclick={(e) => e.target === box && box.close()}>
	<div class="sheet">
		<header><b>Use a stack</b><button type="button" class="s-icon" aria-label="Close" onclick={() => box?.close()}><Icon name="close" /></button></header>
		<ul>
			{#each shelf.mine.filter(fits) as k (k.name)}{@render one(k, true)}{/each}
			{#each START.filter(fits) as k (k.name)}{@render one(k, false)}{/each}
		</ul>
		{#if editor.steps.length}
			<p class="s-note">{editor.steps.length === 1 ? 'The step' : `The ${editor.steps.length} steps`} you have now would be replaced. Undo brings them back.</p>
			<form onsubmit={(e) => (e.preventDefault(), keep())}>
				<input type="text" maxlength="60" autocomplete="off" placeholder="Keep this one as…" aria-label="Name for this stack" bind:value={name} />
				<button type="submit" class="s-chip" disabled={!name.trim()}>Keep</button>
			</form>
			<button type="button" class="s-chip" onclick={link}><Icon name="copy" size={17} />Copy this one as a link</button>
		{/if}
		{#if said}<p class="s-note" role="status">{said}</p>{/if}
	</div>
</dialog>

<style>
	dialog { box-sizing: border-box; width: min(28rem, calc(100vw - 1.5rem)); max-height: calc(100dvh - 3rem); margin: auto; padding: 0; border: 1px solid var(--mp-border); border-radius: var(--r-lg); background: var(--mp-bg-elevated); color: var(--mp-text); overflow-y: auto; }
	dialog::backdrop { background: rgba(20, 14, 26, 0.45); }
	.sheet { display: grid; gap: 0.7rem; padding: 0.5rem 1rem 1rem; }
	header { display: flex; align-items: center; justify-content: space-between; margin-right: -0.5rem; }
	ul { display: grid; gap: 0.35rem; margin: 0; padding: 0; list-style: none; }
	li { display: flex; align-items: center; border-radius: 12px; background: var(--mp-bg-subtle); }
	.use { display: grid; flex: 1; gap: 0.1rem; min-width: 0; min-height: 52px; padding: 0.5rem 0.8rem; border: 0; border-radius: 12px; background: none; font-size: 0.92rem; text-align: left; cursor: pointer; }
	.use:hover { background: var(--mp-border); }
	b { font-weight: 600; }
	small { color: var(--mp-text-muted); font-size: 0.8rem; }
	form { display: flex; gap: 0.5rem; }
	input { flex: 1; min-width: 0; height: 44px; box-sizing: border-box; padding: 0 0.8rem; border: 0; border-radius: 12px; background: var(--mp-bg-subtle); color: inherit; font: 1rem var(--ui-font); }
</style>
