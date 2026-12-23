<script lang="ts">
	import Self from './TreeNode.svelte';
	import { isDir, join, type RigEntry } from './paths';

	/** One folder in the sidebar tree. Its folders load the first time it opens. */
	let {
		path,
		label,
		depth = 0,
		current,
		hidden,
		load,
		open
	}: {
		path: string;
		label: string;
		depth?: number;
		current: string;
		hidden: boolean;
		load: (path: string) => Promise<RigEntry[]>;
		open: (path: string) => void;
	} = $props();

	let expanded = $state(false);
	let failed = $state(false);
	let kids = $state.raw<RigEntry[] | null>(null);
	const shown = $derived((kids ?? []).filter((e) => e.type === 'dir' && !e.locked && (hidden || !e.name.startsWith('.'))));

	// Follow the main view down to wherever it is. "/" doesn't: it would open for every disk.
	$effect(() => {
		if (current === path || (path !== '/' && current.startsWith(`${path}/`)) || (path === '/' && !/^\/(mnt|home)(\/|$)/.test(current) && current)) expanded = true;
	});
	$effect(() => {
		if (!expanded || kids) return;
		load(path).then(
			(list) => (kids = list.filter(isDir).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))),
			() => (failed = true)
		);
	});
	const LIMIT = 300;
</script>

<li>
	<div class="node" class:here={current === path} style:padding-left="{depth * 0.8}rem">
		<button type="button" class="twist" aria-expanded={expanded} aria-label={`${expanded ? 'Close' : 'Open'} ${label} in the tree`} onclick={() => (expanded = !expanded)}>
			<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true" class:down={expanded}><path d="m4 2 4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
		</button>
		<button type="button" class="label" title={path} onclick={() => open(path)}>{label}</button>
	</div>
	{#if expanded && kids}
		<ul>
			{#each shown.slice(0, LIMIT) as e (e.name)}
				<Self path={join(path, e.name)} label={e.name} depth={depth + 1} {current} {hidden} {load} {open} />
			{/each}
			{#if shown.length > LIMIT}<li class="more" style:padding-left="{(depth + 2) * 0.8}rem">and {(shown.length - LIMIT).toLocaleString()} more</li>{/if}
		</ul>
	{:else if expanded && failed}
		<p class="more" style:padding-left="{(depth + 2) * 0.8}rem">Can't open</p>
	{/if}
</li>

<style>
	ul { list-style: none; margin: 0; padding: 0; }
	li { list-style: none; min-width: 0; }
	.node { display: flex; align-items: center; border-radius: 8px; }
	.node:hover { background: var(--mp-bg-hover); }
	.node.here { background: var(--mp-bg-subtle); }
	.node.here .label { color: var(--mp-text); font-weight: 600; }
	button { border: 0; background: none; color: var(--mp-text-body); font: 0.8rem var(--ui-font); cursor: pointer; padding: 0; }
	.twist { flex: none; width: 1.5rem; height: 1.75rem; display: grid; place-items: center; color: var(--mp-text-faint); }
	.twist svg { transition: transform 0.12s; }
	.twist svg.down { transform: rotate(90deg); }
	.label { flex: 1; min-width: 0; height: 1.75rem; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding-right: 0.5rem; }
	.more { margin: 0; font: 0.74rem var(--ui-font); color: var(--mp-text-faint); padding-block: 0.2rem; }
	@media (max-width: 860px) { .twist { width: 2.4rem; height: 2.5rem; } .label { height: 2.5rem; font-size: 0.9rem; } }
</style>
