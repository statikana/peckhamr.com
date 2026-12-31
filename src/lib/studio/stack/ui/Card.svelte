<script lang="ts" module>
	/** What a card shows of its step. Whoever does the work fills it in: pictures here, video and sound on their side. */
	export interface Look {
		picture: ImageBitmap | null | undefined;
		/** What came out, where that's another size than what went in. */
		size: string;
		/** Why it couldn't do its work. */
		problem: string;
		note: string;
		/** How it sounds: how loud, from start to end. */
		shape?: Float32Array;
		/** There's no picture in it, so the action's own stands there. */
		bare?: boolean;
		/** It isn't up to date yet. */
		busy: boolean;
	}
</script>

<script lang="ts">
	/** One step of the stack: how it looks after it, what it does, and its controls while it's open. */
	import type { Snippet } from 'svelte';
	import type { Action } from '../action.ts';
	import type { Step } from '../stack.ts';
	import Icon from './Icon.svelte';
	import Thumb from './Thumb.svelte';
	import Wave from './Wave.svelte';

	interface Props {
		step: Step;
		action: Action;
		look: Look;
		open: boolean;
		place: string;
		onopen(): void;
		ontoggle(): void;
		onmenu(at: { x: number; y: number }): void;
		ongrip(e: PointerEvent): void;
		onkey(e: KeyboardEvent): void;
		children: Snippet;
	}
	let { step, action, look, open, place, onopen, ontoggle, onmenu, ongrip, onkey, children }: Props = $props();
	const name = $derived(action.says(step.values));
</script>

<article class="card" class:open class:off={!step.on} aria-label="{place}: {name}">
	<header>
		<button type="button" class="grip" aria-label="Move {name}. Arrow keys work too." onpointerdown={ongrip} onkeydown={onkey}><Icon name="grip" size={18} /></button>
		<button type="button" class="main" aria-expanded={open} onclick={onopen}>
			{#if look.bare}<span class="bare"><Icon path={action.icon} size={24} /></span>{:else}<Thumb picture={look.picture} old={look.busy} />{/if}
			<span class="words">
				<b>{name}</b>
				{#if step.area}<small>{step.area.outside ? 'Everywhere but in' : 'Only in'} {step.area.shape === 'box' ? 'a box' : 'an oval'}</small>{/if}
				{#if !step.on}<small>Off</small>{:else if look.problem}<small class="problem">{look.problem}</small>{:else if look.size}<small>{look.size}</small>{/if}
				{#if step.on && look.shape && !look.problem}<Wave shape={look.shape} />{/if}
				{#if step.on && look.note && !look.problem}<small>{look.note}</small>{/if}
			</span>
		</button>
		<button type="button" class="s-icon" role="switch" aria-checked={step.on} aria-label="{name}: on" title={step.on ? 'Turn it off' : 'Turn it on'} onclick={ontoggle}><Icon name={step.on ? 'on' : 'off'} /></button>
		<button
			type="button"
			class="s-icon more"
			aria-label="More for {name}"
			aria-haspopup="menu"
			onclick={(e) => {
				const box = e.currentTarget.getBoundingClientRect();
				onmenu({ x: box.right - 180, y: box.bottom + 4 });
			}}><Icon name="more" /></button>
	</header>
	{#if open}<div class="body">{@render children()}</div>{/if}
</article>

<style>
	.card { border: 1px solid transparent; border-radius: var(--r-md); background: var(--card); }
	.card.open { border-color: var(--mp-border-strong); }
	header { display: flex; align-items: center; }
	.grip { display: grid; place-items: center; flex: none; align-self: stretch; width: 32px; padding: 0; border: 0; border-radius: var(--r-md) 0 0 var(--r-md); background: none; color: var(--mp-text-faint); cursor: grab; touch-action: none; }
	.main { display: flex; flex: 1; align-items: center; gap: 0.7rem; min-width: 0; min-height: 66px; padding: 0.4rem 0; border: 0; background: none; text-align: left; cursor: pointer; }
	.words { display: grid; flex: 1; min-width: 0; }
	.bare { display: grid; place-items: center; flex: none; width: 40px; height: 52px; color: var(--mp-text-muted); }
	b { font-weight: 600; font-size: 0.95rem; line-height: 1.25; overflow-wrap: anywhere; }
	small { color: var(--mp-text-muted); font-size: 0.8rem; font-variant-numeric: tabular-nums; }
	.problem { color: var(--mp-orange); }
	.off :is(.words,   :global(.thumb), .bare) { opacity: 0.5; }
	.more { margin: 0 0.2rem 0 -0.5rem; }
	.body { display: grid; gap: 0.8rem; padding: 0.3rem 0.85rem 0.9rem; }
</style>
