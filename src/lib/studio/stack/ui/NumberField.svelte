<script lang="ts">
	/**
	 * A number without a slider: − and + (held, they go on), typing, dragging sideways on it with a mouse,
	 * and the usual values as buttons.
	 */
	import type { NumberKind } from '../action.ts';
	import Icon from './Icon.svelte';

	let { kind, value, set }: { kind: NumberKind; value: number; set: (value: number, more?: boolean) => void } = $props();
	const id = $props.id();
	/** What's being typed, until it's a number that will do. */
	let typed = $state<string | null>(null);
	const shown = $derived(typed ?? `${value}`);

	function go(to: number, more = false) {
		typed = null;
		const next = kind.clean(to);
		if (next !== value || !more) set(next, more);
	}
	/** To the next whole step: 4.3 goes to 5, not to 5.3. */
	function step(by: number, more = false) {
		const at = value / kind.step;
		const to = by > 0 ? Math.floor(at + 1e-6) + by : Math.ceil(at - 1e-6) + by;
		go(to * kind.step, more);
	}

	/** Held: after a moment it goes on by itself, and then faster. The click that ends it doesn't count. */
	let held = 0;
	function hold(e: PointerEvent & { currentTarget: HTMLElement }, by: number) {
		held = 0;
		if (e.button) return;
		const button = e.currentTarget;
		button.setPointerCapture(e.pointerId);
		let timer = setTimeout(function on() {
			held++;
			step(by * (held > 40 ? 10 : held > 15 ? 3 : 1), true);
			timer = setTimeout(on, 70);
		}, 380);
		button.addEventListener(
			'lostpointercapture',
			() => {
				clearTimeout(timer);
				if (held) set(value);
			},
			{ once: true }
		);
	}
	const click = (by: number) => (held ? (held = 0) : step(by));

	/** Sideways with the mouse: a pixel and a half for each step, and ten times as fast with Shift. */
	function drag(e: PointerEvent & { currentTarget: HTMLInputElement }) {
		const input = e.currentTarget;
		if (e.pointerType === 'touch' || e.button || document.activeElement === input) return;
		e.preventDefault();
		const from = value;
		const start = e.clientX;
		let moved = false;
		const move = (m: PointerEvent) => {
			const by = (m.clientX - start) / 1.5;
			moved ||= Math.abs(by) > 2;
			if (moved) go(from + Math.round(by) * kind.step * (m.shiftKey ? 10 : 1), true);
		};
		const up = () => {
			removeEventListener('pointermove', move);
			removeEventListener('pointerup', up);
			document.documentElement.style.cursor = '';
			if (moved) set(value);
			else {
				input.focus();
				input.select();
			}
		};
		document.documentElement.style.cursor = 'ew-resize';
		addEventListener('pointermove', move);
		addEventListener('pointerup', up);
	}

	function type(text: string) {
		typed = text;
		const n = Number(text.replace(',', '.').replace('−', '-'));
		if (text.trim() && Number.isFinite(n) && n >= kind.min && n <= kind.max) set(kind.clean(n), true);
	}
	function typedAll() {
		if (typed === null) return;
		const n = Number(typed.replace(',', '.').replace('−', '-'));
		go(typed.trim() && Number.isFinite(n) ? n : value);
	}
	function key(e: KeyboardEvent & { currentTarget: HTMLInputElement }) {
		if (e.key === 'Enter') e.currentTarget.blur();
		else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
			e.preventDefault();
			step((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1));
		}
	}
</script>

<div class="number">
	<label class="s-label" for={id}>{kind.label}</label>
	<div class="set">
		<button type="button" class="s-icon" aria-label="Less" disabled={value <= kind.min} onpointerdown={(e) => hold(e, -1)} oncontextmenu={(e) => e.preventDefault()} onclick={() => click(-1)}><Icon name="minus" /></button>
		<span class="value" style:--long={Math.max(2, shown.length)}>
			<input {id} type="text" inputmode="decimal" autocomplete="off" value={shown} onpointerdown={drag} oninput={(e) => type(e.currentTarget.value)} onblur={typedAll} onkeydown={key} onfocus={(e) => e.currentTarget.select()} />{#if kind.unit}<span aria-hidden="true">{kind.unit.trim()}</span>{/if}
		</span>
		<button type="button" class="s-icon" aria-label="More" disabled={value >= kind.max} onpointerdown={(e) => hold(e, 1)} oncontextmenu={(e) => e.preventDefault()} onclick={() => click(1)}><Icon name="plus" /></button>
		{#if kind.min < 0}
			<!-- An iPhone's number keys have no minus. -->
			<button type="button" class="s-icon turn" aria-label="The other way" disabled={!value} onclick={() => go(-value)}>±</button>
		{/if}
	</div>
	{#if kind.usual.length}
		<div class="s-row usual">
			{#each kind.usual as u (u.label)}<button type="button" class="s-chip" aria-pressed={value === u.value} onclick={() => go(u.value)}>{u.label}</button>{/each}
		</div>
	{/if}
</div>

<style>
	.number { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 0.4rem 0.6rem; }
	.set { display: flex; align-items: center; border-radius: 14px; background: var(--mp-bg-subtle); touch-action: manipulation; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
	.set :global(.s-icon:hover:not(:disabled)) { background: var(--mp-border); }
	.value { display: flex; align-items: baseline; justify-content: center; gap: 0.15rem; min-width: 4.4rem; padding: 0 0.2rem; }
	.value span { color: var(--mp-text-muted); font-size: 0.84rem; }
	input { width: calc(var(--long) * 1ch + 0.3rem); padding: 0.55rem 0; border: 0; border-radius: 6px; background: none; color: inherit; font: 600 1rem var(--ui-font); font-variant-numeric: tabular-nums; text-align: center; }
	.set .turn { display: none; font-size: 1.15rem; }
	.usual { grid-column: 1 / -1; }
	@media (hover: hover) and (pointer: fine) { input:not(:focus) { cursor: ew-resize; } }
	@media (pointer: coarse) { .set .turn { display: grid; } }
</style>
