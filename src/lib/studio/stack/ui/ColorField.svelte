<script lang="ts">
	/** A color: from the picture, from the usual ones, from the device's own chooser, or typed. */
	import type { ColorKind } from '../action.ts';
	import Icon from './Icon.svelte';
	import type { Stage } from './stage.svelte.ts';
	import type { Place } from './view.svelte.ts';

	let { kind, value, set, stage }: { kind: ColorKind; value: string; set: (value: string, more?: boolean, at?: Place) => void; stage: Stage } = $props();
	const USUAL = ['#ffffff', '#000000', '#808080', '#ff6188', '#fc9867', '#ffd866', '#a9dc76', '#78dce8', '#ab9df2'];
	const id = $props.id();
	let typed = $state<string | null>(null);

	function type(text: string) {
		typed = text;
		const short = text.trim().replace(/^#?/, '#').toLowerCase();
		const long = /^#[0-9a-f]{3}$/.test(short) ? short.replace(/[0-9a-f]/g, '$&$&') : short;
		if (/^#[0-9a-f]{6}$/.test(long)) set(long, true);
	}
	const picking = $derived(stage.picking?.what === kind.label);
	const pick = () =>
		(stage.picking = picking ? null : {
			what: kind.label,
			// As it goes into the step: after it, the color may be gone.
			before: true,
			done(hex, at) {
				typed = null;
				set(hex, false, at);
				stage.picking = null;
			}
		});
</script>

<div class="color">
	<label class="s-label" for={id}>{kind.label}</label>
	<div class="s-row">
		<label class="well" class:clear={value === 'none'} style:--it={value === 'none' ? 'transparent' : value}>
			<input type="color" aria-label="{kind.label}: choose" value={value === 'none' ? '#ffffff' : value} oninput={(e) => ((typed = null), set(e.currentTarget.value, true))} onchange={(e) => set(e.currentTarget.value)} />
		</label>
		<input {id} class="hex" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="see-through" value={typed ?? (value === 'none' ? '' : value)} oninput={(e) => type(e.currentTarget.value)} onblur={() => (typed = null)} onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
		<button type="button" class="s-icon" aria-label="Take it from the picture" title="Take it from the picture" aria-pressed={picking} onclick={pick}><Icon name="drop" /></button>
	</div>
	<div class="usual">
		{#if kind.clear}<button type="button" class="dot clear" aria-label="See-through" title="See-through" aria-pressed={value === 'none'} onclick={() => ((typed = null), set('none'))}></button>{/if}
		{#each USUAL as hex (hex)}<button type="button" class="dot" style:--it={hex} aria-label={hex} title={hex} aria-pressed={value === hex} onclick={() => ((typed = null), set(hex))}></button>{/each}
	</div>
</div>

<style>
	.color { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 0.4rem 0.6rem; }
	.well { position: relative; width: 44px; height: 44px; box-sizing: border-box; border: 1px solid var(--mp-border-strong); border-radius: 12px; background: var(--it); cursor: pointer; }
	.well input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
	.well:focus-within { outline: 2px solid var(--mp-cyan); outline-offset: 1px; }
	.hex { width: 6.6rem; height: 44px; box-sizing: border-box; padding: 0 0.6rem; border: 0; border-radius: 12px; background: var(--mp-bg-subtle); color: inherit; font: 1rem var(--mono-font); }
	.hex::placeholder { color: var(--mp-text-muted); font: 0.86rem var(--ui-font); }
	.usual { grid-column: 1 / -1; display: flex; flex-wrap: wrap; margin: 0 -7px; }
	/* 30 to look at, 44 to touch. */
	.dot { width: 44px; height: 44px; padding: 0; border: 7px solid transparent; border-radius: 50%; background: var(--it) padding-box; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--mp-text) 25%, transparent); background-clip: padding-box; cursor: pointer; }
	.dot[aria-pressed='true'] { outline: 2px solid var(--mp-text); outline-offset: -5px; }
	.clear { --it: repeating-conic-gradient(#c9c4c6 0 25%, #fff 0 50%) 0 0 / 12px 12px; background: var(--it); background-clip: padding-box; }
</style>
