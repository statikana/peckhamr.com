<script lang="ts">
	/**
	 * How working on a file is laid out, whatever it is. On a laptop the file is on the left and its stack on
	 * the right. On a phone the file stays on top, the stack goes by under it, and the result stays at the bottom.
	 */
	import type { Snippet } from 'svelte';
	import type { Action } from '../action.ts';
	import type { Editor } from '../editor.svelte.ts';
	import Adder from './Adder.svelte';
	import Icon from './Icon.svelte';
	import Kept from './Kept.svelte';
	import type { Stage } from './stage.svelte.ts';
	import './ui.css';

	interface Props {
		editor: Editor;
		stage: Stage;
		/** Everything that can be added, and the ones used most. */
		actions: Map<string, Action>;
		usual: string[];
		/** Adds it, in front of the step at `at`. */
		add(id: string, at: number): void;
		/** The file itself. */
		picture: Snippet;
		/** Between undo and "Original". */
		tools: Snippet;
		/** The cards. What's given asks what to add there. */
		cards: Snippet<[(at: number) => void]>;
		result: Snippet;
		/** For its own keys. It says whether it was one. */
		onkey?: (e: KeyboardEvent) => boolean;
	}
	let { editor, stage, actions, usual, add, picture, tools, cards, result, onkey }: Props = $props();
	/** Asking what to add, and in front of which step. */
	let adding = $state<number | null>(null);
	let stacks = $state(false);
	let list = $state<HTMLElement>();

	// The card that opens comes into view, under the picture.
	$effect(() => {
		const { open } = editor;
		if (open === 'file' || open === 'result') return;
		const frame = requestAnimationFrame(() => list?.querySelector(`[data-step="${open}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
		return () => cancelAnimationFrame(frame);
	});

	function key(e: KeyboardEvent) {
		const typing = (e.target as HTMLElement).closest?.('input, textarea, select, dialog');
		if ((e.ctrlKey || e.metaKey) && !e.altKey && !typing) {
			const redo = e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z');
			if (redo) editor.redo();
			else if (e.key.toLowerCase() === 'z') editor.undo();
			else return;
			e.preventDefault();
		} else if (e.key === 'Escape' && !typing && !e.defaultPrevented) editor.open = 'result';
		else if (!typing && onkey?.(e)) e.preventDefault();
	}
</script>

<svelte:window onkeydown={key} />

<div class="stack work">
	<section class="picture" aria-label="The file">
		{@render picture()}
		<div class="bar">
			<button type="button" class="s-icon" aria-label="Undo" title="Undo (Ctrl Z)" disabled={!editor.canUndo} onclick={() => editor.undo()}><Icon name="undo" /></button>
			<button type="button" class="s-icon" aria-label="Redo" title="Redo (Ctrl Shift Z)" disabled={!editor.canRedo} onclick={() => editor.redo()}><Icon name="redo" /></button>
			{@render tools()}
			<button
				type="button"
				class="s-chip hold"
				aria-pressed={stage.holding}
				title="Hold it down"
				onpointerdown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), (stage.holding = true))}
				onlostpointercapture={() => (stage.holding = false)}
				oncontextmenu={(e) => e.preventDefault()}
				onkeydown={(e) => e.key === ' ' && (e.preventDefault(), (stage.holding = true))}
				onkeyup={(e) => e.key === ' ' && (stage.holding = false)}>Original</button>
		</div>
	</section>

	<section class="side" aria-label="What’s done to it" bind:this={list}>
		<div class="usual">
			{#each usual as id (id)}{@const a = actions.get(id)!}<button type="button" class="s-chip" onclick={() => add(id, editor.steps.length)}><Icon path={a.icon} size={18} />{a.name}</button>{/each}
			<button type="button" class="s-chip" onclick={() => (adding = editor.steps.length)}><Icon name="plus" size={18} />All actions</button>
			<button type="button" class="s-chip" onclick={() => (stacks = true)}><Icon name="stack" size={18} />Stacks</button>
		</div>
		{@render cards((at) => (adding = at))}
		<div class="end">{@render result()}</div>
	</section>
</div>

{#if adding !== null}
	<Adder actions={[...actions.values()]} onpick={(a) => add(a.id, adding!)} onclose={() => (adding = null)} />
{/if}

{#if stacks}<Kept {editor} {actions} onclose={() => (stacks = false)} />{/if}

<style>
	.work { --bar: 48px; }
	.picture { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--mp-bg-subtle); }
	.picture :global(> .stage) { flex: 1; min-height: 0; }
	.bar { display: flex; align-items: center; flex: none; height: var(--bar); padding: 0 0.4rem; }
	.hold { touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
	.usual { display: flex; gap: 0.4rem; overflow-x: auto; scrollbar-width: none; margin: 0 -0.8rem 0.7rem; padding: 1px 0.8rem; }
	.usual .s-chip { flex: none; }

	/* On a phone the page itself scrolls. */
	.picture { position: sticky; z-index: 5; top: 0; height: calc(44svh + env(safe-area-inset-top)); padding-top: env(safe-area-inset-top); box-sizing: border-box; }
	.side { display: flex; flex-direction: column; min-height: calc(56svh - 4rem); padding: 0.7rem 0.8rem 0; }
	.side :global([data-step]) { scroll-margin: calc(44svh + env(safe-area-inset-top) + 0.6rem) 0 calc(6rem + env(safe-area-inset-bottom)); }
	.end { position: sticky; z-index: 4; bottom: 0; margin: auto -0.8rem 0; padding: 1.4rem 0.4rem calc(0.5rem + env(safe-area-inset-bottom)); background: linear-gradient(transparent, var(--mp-bg) 1.4rem); pointer-events: none; }
	.end > :global(*) { pointer-events: auto; }

	@media (min-width: 900px) {
		.work { display: grid; grid-template-columns: minmax(0, 1fr) 25.5rem; height: calc(100dvh - 4.4rem); border-top: 1px solid var(--mp-border); }
		.picture { position: relative; height: auto; padding: 0; }
		.side { min-height: 0; padding: 0.9rem 1rem 0; overflow-y: auto; }
		.side :global([data-step]) { scroll-margin: 1rem 0 6rem; }
		.usual { flex-wrap: wrap; margin-inline: 0; padding-inline: 0; }
		.end { margin-inline: -1rem; padding-inline: 1rem; padding-bottom: 0.9rem; }
	}
</style>
