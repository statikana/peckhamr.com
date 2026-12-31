<script lang="ts">
	/** Marks on the picture: draws them into the stage's canvas, with handles over the one that's selected, and the field a text is typed in. */
	import { flushSync, untrack } from 'svelte';
	import { font } from '../markup/font.ts';
	import { measure } from '../markup/paint.ts';
	import { Painter } from '../markup/painter.ts';
	import { boxOf, letters } from '../markup/shapes.ts';
	import { markingOf } from './marking.svelte.ts';
	import type { Part } from './parts.ts';

	let { part }: { part: Part } = $props();
	const marks = untrack(() => markingOf(part));
	const painter = new Painter();
	let field = $state<HTMLTextAreaElement>();
	let lettered = $state(0);
	void font().then(() => lettered++);

	/** Until the picture as it goes in is on the stage, what's there has the marks in it already. */
	const ready = $derived(part.stage.engine.shown?.key === part.work.keys[part.work.at === 'end' ? part.work.keys.length - 1 : part.work.at]);
	$effect(() => {
		void lettered;
		const { shapes } = marks;
		const held = marks.held?.at ?? (marks.typing ? marks.at : null) ?? shapes.length;
		const { stage } = part;
		if (!ready) return;
		stage.paint = (ctx, under) => painter.draw(ctx, under, shapes, held);
		return () => (stage.paint = null);
	});
	$effect(() => {
		const { cursor } = marks;
		return untrack(() => part.stage).use({ cursor, down: marks.down, move: marks.move, up: marks.up, cancel: marks.cancel, hover: marks.hover });
	});
	$effect(() => {
		void marks.kept;
		untrack(() => marks.check());
	});

	marks.focus = () => {
		flushSync();
		field?.focus({ preventScroll: true });
		field?.setSelectionRange(field.value.length, field.value.length);
	};

	// Safari leaves the cursor in a field that's hidden, and the keyboard open.
	$effect(() => void (marks.typing || field?.blur()));

	const chosen = $derived(marks.selected);
	const box = $derived.by(() => (void lettered, chosen && boxOf(chosen, part.size, measure)));
	const text = $derived(chosen?.kind === 'text' ? chosen : null);
	/** How high its letters are on the screen. */
	const high = $derived(text ? letters(text, part.size) * part.stage.view.scale : 16);
	/** An iPhone zooms the page in for a field with letters below 16, so it's never less, and drawn smaller. */
	const own = $derived(Math.max(16, high));

	// With a keyboard on the screen there's little room left. What's typed goes in the middle of it, large enough to read.
	const touch = matchMedia('(pointer: coarse)').matches;
	let back: (() => void) | null = null;
	$effect(() => {
		const { typing } = marks;
		const { stage } = part;
		void stage.view.stageH;
		untrack(() => {
			if (typing && touch && text && box) {
				const before = stage.view.show({ x: box.x + Math.min(box.w, 0.5) / 2, y: box.y + box.h / 2 }, 20 / letters(text, part.size));
				back ??= before;
			} else if (!typing) {
				back?.();
				back = null;
			}
		});
	});
	/** The click that follows a tap would take the cursor out of the field again. */
	const stay = (e: TouchEvent) => marks.typing && e.cancelable && !(e.target as HTMLElement).closest('button, a, textarea') && e.preventDefault();
</script>

<svelte:window onkeydowncapture={marks.key} />
<svelte:document ontouchend={stay} />

{#if box && !marks.held && chosen && chosen.kind !== 'arrow' && chosen.kind !== 'line'}
	<div class="around" style:left="{box.x * 100}%" style:top="{box.y * 100}%" style:width="{box.w * 100}%" style:height="{box.h * 100}%"></div>
{/if}
{#each marks.handles as h (h.name)}<i class:side={h.name.length === 1} class:up={h.name === 'e' || h.name === 'w'} style:left="{h.x * 100}%" style:top="{h.y * 100}%"></i>{/each}

<!-- The letters themselves are drawn on the picture. Here one only sees the cursor. -->
<textarea
	bind:this={field}
	class:away={!marks.typing}
	tabindex="-1"
	aria-label="Text on the picture"
	autocomplete="off"
	spellcheck="false"
	style:left="{(text?.x ?? 0) * 100}%"
	style:top="{(text?.y ?? 0) * 100}%"
	style:font-size="{own}px"
	style:width="{((box?.w ?? 0) * part.stage.view.wide * own) / high + own * 2}px"
	style:height="{((box?.h ?? 0) * part.stage.view.high * own) / high + own * 0.3}px"
	style:scale={high / own}
	style:caret-color={text?.color}
	value={text?.text ?? ''}
	oninput={(e) => marks.typed(e.currentTarget.value)}
	onblur={() => marks.finish()}
	onkeydown={(e) => {
		if (e.key !== 'Escape' && !(e.key === 'Enter' && (e.ctrlKey || e.metaKey))) return;
		e.preventDefault();
		e.stopPropagation();
		marks.letGo();
		e.currentTarget.blur();
	}}
></textarea>

<style>
	.around, i { position: absolute; pointer-events: none; }
	/* Light on dark, so it shows on every picture. */
	.around { margin: -4px; border: 4px solid transparent; outline: 1.5px dashed #fff; outline-offset: -1px; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45), inset 0 0 0 1px rgba(0, 0, 0, 0.2); border-radius: 3px; }
	i { width: 15px; height: 15px; translate: -50% -50%; border-radius: 50%; background: #fff; box-shadow: 0 0 0 1.5px rgba(0, 0, 0, 0.55), 0 1px 4px rgba(0, 0, 0, 0.4); }
	.side { width: 24px; height: 7px; border-radius: 4px; }
	.up { width: 7px; height: 24px; }
	textarea { position: absolute; box-sizing: border-box; margin: 0; padding: 0; border: 0; outline: none; background: none; color: transparent; -webkit-text-fill-color: transparent; font-family: 'Studio marks', 'Inter Tight', sans-serif; font-weight: 650; line-height: 1.2; white-space: pre; overflow: hidden; resize: none; transform-origin: 0 0; user-select: text; -webkit-user-select: text; text-rendering: geometricPrecision; }
	textarea::selection { background: rgba(31, 117, 224, 0.4); }
	.away { visibility: hidden; pointer-events: none; }
</style>
