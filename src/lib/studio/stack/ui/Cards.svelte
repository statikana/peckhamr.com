<script lang="ts">
	/**
	 * The steps, one under the other in the order they're done. A card is dragged by its grip, or moved with
	 * the arrow keys on it. Between two cards there's a plus, for something that belongs right there.
	 */
	import { tick, type Snippet } from 'svelte';
	import Menu from '../../../cosmo/Menu.svelte';
	import type { Action } from '../action.ts';
	import type { Editor } from '../editor.svelte.ts';
	import type { Step } from '../stack.ts';
	import Card, { type Look } from './Card.svelte';
	import Icon from './Icon.svelte';
	import '../../../cosmo/view.css';

	interface Props {
		editor: Editor;
		actions: Map<string, Action>;
		look(step: Step, at: number): Look;
		/** Asks what to add, in front of the step at `at`. */
		onadd(at: number): void;
		/** What's in the open card. */
		controls: Snippet<[Step]>;
	}
	let { editor, actions, look, onadd, controls }: Props = $props();
	let list = $state<HTMLElement>();
	let menu = $state<{ id: string; x: number; y: number } | null>(null);
	let drag = $state<{ id: string; from: number; to: number; by: number; high: number } | null>(null);

	const boxes = () => [...list!.querySelectorAll<HTMLElement>(':scope > [data-step]')];

	/** Follows the pointer. The others make room, and the order changes when it's let go. */
	async function grip(e: PointerEvent, step: Step, from: number) {
		if (e.button) return;
		e.preventDefault();
		const pointer = e.pointerId;
		const open = editor.open;
		// Open cards are too tall to move around.
		editor.open = 'result';
		await tick();
		const tops = boxes().map((b) => b.getBoundingClientRect());
		if (tops.length < 2) return void (editor.open = open);
		const scroller = scrollerOf(list!);
		const began = scroller.scrollTop;
		const high = tops[from].height;
		let y = e.clientY;
		const start = Math.min(tops[from].bottom - 10, Math.max(tops[from].top + 10, y));
		const middle = (tops[from].top + tops[from].bottom) / 2;
		drag = { id: step.id, from, to: from, by: 0, high };
		const place = () => {
			const by = y - start + scroller.scrollTop - began;
			const at = middle + by;
			let to = from;
			for (const [i, b] of tops.entries()) {
				const half = (b.top + b.bottom) / 2;
				if (i < from && at < half + 4) to = Math.min(to, i);
				if (i > from && at > half - 4) to = Math.max(to, i);
			}
			drag = { id: step.id, from, to, by, high };
		};
		let frame = requestAnimationFrame(function go() {
			// At the edge the list goes along.
			const box = scroller === document.scrollingElement ? { top: list!.dataset.top ? Number(list!.dataset.top) : 0, bottom: innerHeight } : scroller.getBoundingClientRect();
			const edge = y < box.top + 60 ? -8 : y > box.bottom - 100 ? 8 : 0;
			if (edge) {
				scroller.scrollBy(0, edge);
				place();
			}
			frame = requestAnimationFrame(go);
		});
		const move = (m: PointerEvent) => {
			if (m.pointerId !== pointer) return;
			y = m.clientY;
			place();
		};
		const end = (m: PointerEvent) => {
			if (m.pointerId !== pointer) return;
			cancelAnimationFrame(frame);
			for (const [name, fn] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]] as const) removeEventListener(name, fn);
			const to = drag?.to ?? from;
			drag = null;
			if (m.type === 'pointerup' && to !== from) editor.move(step.id, to);
			if (open === step.id) editor.open = open;
		};
		addEventListener('pointermove', move);
		addEventListener('pointerup', end);
		addEventListener('pointercancel', end);
	}
	function scrollerOf(el: HTMLElement): Element {
		for (let up = el.parentElement; up; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowY) && up.scrollHeight > up.clientHeight) return up;
		return document.scrollingElement!;
	}
	/** How far a card moves aside for the one that's dragged. */
	const aside = (at: number) => (!drag || at === drag.from ? 0 : at > drag.from && at <= drag.to ? -drag.high - GAP : at < drag.from && at >= drag.to ? drag.high + GAP : 0);
	const GAP = 22;

	async function key(e: KeyboardEvent, step: Step, at: number) {
		const by = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
		if (by) {
			e.preventDefault();
			editor.move(step.id, at + by);
			await tick();
			list?.querySelector<HTMLElement>(`[data-step="${step.id}"] .grip`)?.focus();
		} else if (e.key === 'Delete' || e.key === 'Backspace') {
			e.preventDefault();
			editor.remove(step.id);
		}
	}
	const chosen = $derived(menu ? editor.steps.findIndex((s) => s.id === menu!.id) : -1);
</script>

<div class="cards" class:dragging={drag} bind:this={list} role="list">
	{#each editor.steps as step, i (step.id)}
		{@const action = actions.get(step.do)}
		<button type="button" class="between" aria-label="Add something here" title="Add something here" onclick={() => onadd(i)}><Icon name="plus" size={14} /></button>
		{#if action}
			<div role="listitem" data-step={step.id} class:held={drag?.id === step.id} style:translate={drag ? `0 ${drag.id === step.id ? drag.by : aside(i)}px` : undefined}>
				<Card
					{step}
					{action}
					look={look(step, i)}
					open={editor.open === step.id}
					place="Step {i + 1}"
					onopen={() => (editor.open = editor.open === step.id ? 'result' : step.id)}
					ontoggle={() => editor.toggle(step.id)}
					onmenu={(at) => (menu = { id: step.id, ...at })}
					ongrip={(e) => grip(e, step, i)}
					onkey={(e) => key(e, step, i)}
				>
					{@render controls(step)}
				</Card>
			</div>
		{/if}
	{/each}
</div>

{#if menu && chosen >= 0}
	{@const { id } = menu}
	<Menu at={menu} title={actions.get(editor.steps[chosen].do)!.says(editor.steps[chosen].values)} onclose={() => (menu = null)}>
		<button type="button" role="menuitem" disabled={chosen === 0} onclick={() => editor.move(id, chosen - 1)}>Move up</button>
		<button type="button" role="menuitem" disabled={chosen === editor.steps.length - 1} onclick={() => editor.move(id, chosen + 1)}>Move down</button>
		<button type="button" role="menuitem" onclick={() => editor.copy(id)}>Copy</button>
		<button type="button" role="menuitem" class="danger" onclick={() => editor.remove(id)}>Take out</button>
	</Menu>
{/if}

<style>
	.cards { display: grid; }
	/* A thin line from card to card, with the plus on it. The part to touch is larger than what's seen. */
	.between { position: relative; justify-self: start; display: grid; place-items: center; width: 22px; height: 22px; margin-left: 47px; padding: 0; border: 0; background: linear-gradient(var(--mp-border-strong), var(--mp-border-strong)) center / 1.5px 100% no-repeat; color: var(--mp-text-muted); cursor: pointer; }
	.between::before { content: ''; position: absolute; z-index: 1; inset: -9px -14px; }
	.between :global(svg) { position: relative; padding: 1px; border-radius: 50%; background: var(--mp-bg); }
	.between:hover :global(svg) { background: var(--mp-text); color: var(--mp-bg); }
	.dragging .between { visibility: hidden; }
	.dragging [data-step] { transition: translate 0.14s; }
	.dragging .held { position: relative; z-index: 2; transition: none; filter: drop-shadow(0 6px 18px rgba(0, 0, 0, 0.22)); }
</style>
