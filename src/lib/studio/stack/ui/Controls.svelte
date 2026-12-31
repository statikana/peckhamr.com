<script lang="ts">
	/** An action's controls, made from its values. */
	import type { Action } from '../action.ts';
	import ColorField from './ColorField.svelte';
	import NumberField from './NumberField.svelte';
	import type { Stage } from './stage.svelte.ts';

	let { action, values, set, stage }: { action: Action; values: Record<string, any>; set: (values: Record<string, unknown>, more?: boolean) => void; stage: Stage } = $props();
	const shown = $derived(Object.entries(action.values).filter(([, kind]) => kind.kind !== 'own' && (!kind.when || kind.when(values))));
</script>

{#each shown as [name, kind] (name)}
	{#if kind.kind === 'number'}
		<NumberField {kind} value={values[name]} set={(v, more) => set({ [name]: v }, more)} />
	{:else if kind.kind === 'color'}
		<ColorField {kind} value={values[name]} set={(v, more, at) => set({ [name]: v, ...(at && kind.spot ? { [kind.spot]: at } : {}) }, more)} {stage} />
	{:else if kind.kind === 'choice'}
		<div class="choice" role="radiogroup" aria-label={kind.label}>
			<span class="s-label">{kind.label}</span>
			<div class="s-row">
				{#each kind.options as o (o.value)}<button type="button" class="s-chip" role="radio" aria-checked={values[name] === o.value} onclick={() => set({ [name]: o.value })}>{o.label}</button>{/each}
			</div>
		</div>
	{:else if kind.kind === 'yes'}
		<label class="yes"><span>{kind.label}</span><input type="checkbox" role="switch" checked={values[name]} onchange={(e) => set({ [name]: e.currentTarget.checked })} /></label>
	{:else if kind.kind === 'text'}
		<label class="text"><span class="s-label">{kind.label}</span><input type="text" placeholder={kind.hint} value={values[name]} oninput={(e) => set({ [name]: e.currentTarget.value }, true)} onchange={(e) => set({ [name]: e.currentTarget.value })} /></label>
	{/if}
{/each}

<style>
	.choice, .text { display: grid; gap: 0.35rem; }
	.yes { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-height: 44px; cursor: pointer; }
	.yes input { appearance: none; flex: none; position: relative; width: 46px; height: 28px; margin: 0; border-radius: 999px; background: var(--mp-border-strong); cursor: pointer; }
	.yes input::before { content: ''; position: absolute; left: 3px; top: 3px; width: 22px; height: 22px; border-radius: 50%; background: #fff; transition: translate 0.12s; }
	.yes input:checked { background: var(--mp-green); }
	.yes input:checked::before { translate: 18px; }
	.text input { height: 44px; box-sizing: border-box; padding: 0 0.7rem; border: 0; border-radius: 12px; background: var(--mp-bg-subtle); color: inherit; font: 1rem var(--ui-font); }
</style>
