<script lang="ts">
	import Self from './FolderTree.svelte';

	/** Cosmo's folders in the sidebar. They're all known already, so nothing loads. */
	type Folder = { id: string; parent_id: string; name: string };
	let { folders, parent = '', depth = 0, current, open }: { folders: Folder[]; parent?: string; depth?: number; current: string; open: (id: string) => void } = $props();

	const kids = $derived(folders.filter((f) => f.parent_id === parent && f.id !== parent));
	const parents = $derived(new Set(folders.map((f) => f.parent_id)));
	let toggled = $state<Record<string, boolean>>({});

	/** Open the way down to the folder on screen. */
	const onPath = $derived.by(() => {
		const byId = new Map(folders.map((f) => [f.id, f]));
		const out = new Set<string>();
		for (let id = current; id && !out.has(id); id = byId.get(id)?.parent_id ?? '') out.add(id);
		return out;
	});
	const isOpen = (id: string) => toggled[id] ?? onPath.has(id);
</script>

<ul>
	{#each kids as f (f.id)}
		<li>
			<div class="node" class:here={current === f.id} style:padding-left="{depth * 0.8}rem">
				{#if parents.has(f.id)}
					<button type="button" class="twist" aria-expanded={isOpen(f.id)} aria-label="{isOpen(f.id) ? 'Close' : 'Open'} {f.name} in the tree" onclick={() => (toggled[f.id] = !isOpen(f.id))}>
						<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true" class:down={isOpen(f.id)}><path d="m4 2 4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
					</button>
				{:else}<span class="twist"></span>{/if}
				<button type="button" class="label" title={f.name} onclick={() => open(f.id)}>{f.name}</button>
			</div>
			{#if parents.has(f.id) && isOpen(f.id)}<Self {folders} parent={f.id} depth={depth + 1} {current} {open} />{/if}
		</li>
	{/each}
</ul>

<style>
	ul { list-style: none; margin: 0; padding: 0; }
	.node { display: flex; align-items: center; border-radius: 8px; }
	.node:hover { background: var(--mp-bg-hover); }
	.node.here { background: var(--mp-bg-subtle); }
	.node.here .label { color: var(--mp-text); font-weight: 600; }
	button { border: 0; background: none; color: var(--mp-text-body); font: 0.8rem var(--ui-font); cursor: pointer; padding: 0; }
	.twist { flex: none; width: 1.5rem; height: 1.75rem; display: grid; place-items: center; color: var(--mp-text-faint); }
	.twist svg { transition: transform 0.12s; }
	.twist svg.down { transform: rotate(90deg); }
	.label { flex: 1; min-width: 0; height: 1.75rem; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding-right: 0.5rem; }
	@media (max-width: 860px) { .twist { width: 2.4rem; height: 2.5rem; } .label { height: 2.5rem; font-size: 0.9rem; } }
</style>
