<script lang="ts" module>
	import type { Place } from './playback';
	import type { RigEntry } from './rig/paths';

	/** One line in the list, whether it's a file in Cosmo or on the rig's disks. */
	export interface Item {
		/** A path on the rig, or an id in Cosmo. */
		key: string;
		entry: RigEntry;
		/** Second line: where a search result is, or what a folder holds. */
		sub?: string;
		starred?: boolean;
		shared?: boolean;
		/** How far a recording was played. */
		place?: Place;
	}
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { SvelteSet } from 'svelte/reactivity';
	import HowFar from './HowFar.svelte';
	import { stateOf } from './playback';
	import FileIcon from './rig/FileIcon.svelte';
	import { extOf } from './rig/fileTypes';
	import { bytes, isDir, LOCKED, sortItems, when, type SortKey } from './rig/paths';

	/**
	 * The file list: sorting, picking (click, shift, ctrl), keyboard, and only the rows on screen in
	 * the page, since some folders hold tens of thousands.
	 */
	let {
		items,
		picked,
		sortKey = $bindable('name'),
		sortUp = $bindable(true),
		ranked = false,
		openKey = '',
		sizes,
		bars = false,
		tall = false,
		dim = false,
		active = true,
		reset = '',
		onopen,
		onmenu,
		onup,
		extra,
		empty
	}: {
		items: Item[];
		picked: SvelteSet<string>;
		sortKey?: SortKey;
		sortUp?: boolean;
		/** From a search: the items come best first, and that order stays until a column is clicked. Rows have room for a third line. */
		ranked?: boolean;
		/** The item in the preview pane. Arrow keys step through files while there is one. */
		openKey?: string;
		/** Measured folder sizes, by key. */
		sizes?: ReadonlyMap<string, { bytes: number; partial?: boolean }>;
		bars?: boolean;
		/** Room for a second line on every row. */
		tall?: boolean;
		dim?: boolean;
		/** Off while a dialog is open, so keys go there. */
		active?: boolean;
		/** Changing this (another folder) forgets the cursor and scrolls to where that folder was. */
		reset?: string;
		onopen: (item: Item) => void;
		onmenu: (item: Item, at: { x: number; y: number }) => void;
		onup?: () => void;
		extra?: Snippet<[Item]>;
		empty: Snippet;
	} = $props();

	const sizeOf = (i: Item) => sizes?.get(i.key)?.bytes ?? i.entry.size;
	let clicked = $state(false);
	const rows = $derived(ranked && !clicked ? items : sortItems(items, sortKey, sortUp, sizeOf, extOf));
	const biggest = $derived(bars ? Math.max(1, ...rows.slice(0, 5000).map(sizeOf)) : 1);
	const pickable = $derived(rows.filter((r) => !r.entry.locked));
	const allPicked = $derived(pickable.length > 0 && picked.size >= pickable.length);

	let scroller = $state<HTMLElement | null>(null);
	let top = $state(0);
	let height = $state(800);
	let rowH = $state(38);
	let cursor = $state(-1);
	let anchor = -1;
	const first = $derived(Math.max(0, Math.floor(top / rowH) - 8));
	const shown = $derived(rows.slice(first, first + Math.ceil(height / rowH) + 16));

	const scrolls = new Map<string, number>();
	let was: string | null = null;
	$effect(() => {
		const now = reset;
		if (was === now) return;
		was = now;
		cursor = anchor = -1;
		clicked = false;
		const y = scrolls.get(now) ?? 0;
		requestAnimationFrame(() => scroller && (scroller.scrollTop = y));
	});

	function sortBy(key: SortKey) {
		clicked = true;
		if (sortKey === key) sortUp = !sortUp;
		else {
			sortKey = key;
			sortUp = key === 'name' || key === 'kind';
		}
	}
	function toggle(i: number, range = false) {
		const { key, entry } = rows[i];
		if (range && anchor >= 0) {
			for (let j = Math.min(anchor, i); j <= Math.max(anchor, i); j++) if (!rows[j]?.entry.locked) picked.add(rows[j].key);
		} else if (picked.has(key)) picked.delete(key);
		else if (!entry.locked) picked.add(key);
		anchor = i;
	}
	function pickAll() {
		if (allPicked) picked.clear();
		else for (const r of pickable) picked.add(r.key);
	}
	function click(e: MouseEvent, i: number) {
		cursor = i;
		if (e.ctrlKey || e.metaKey || e.shiftKey) {
			e.preventDefault();
			toggle(i, e.shiftKey);
		} else onopen(rows[i]);
	}
	function moveTo(i: number) {
		if (!rows.length) return;
		cursor = Math.max(0, Math.min(rows.length - 1, i));
		const y = cursor * rowH;
		if (!scroller) return;
		if (y < scroller.scrollTop) scroller.scrollTop = y;
		else if (y + rowH > scroller.scrollTop + height) scroller.scrollTop = y + rowH - height;
	}
	/** Open the next or previous file, skipping folders. */
	export function step(by: 1 | -1) {
		const at = openKey ? rows.findIndex((r) => r.key === openKey) : cursor;
		for (let i = at + by; i >= 0 && i < rows.length; i += by) {
			if (isDir(rows[i].entry)) continue;
			moveTo(i);
			onopen(rows[i]);
			return;
		}
	}

	function onKey(e: KeyboardEvent) {
		if (!active || e.altKey || e.defaultPrevented) return;
		const el = e.target as HTMLElement;
		if (el.matches?.('input:not([type=checkbox]), select, textarea, [contenteditable]')) return;
		if (e.ctrlKey || e.metaKey) {
			if (e.key === 'a') {
				e.preventDefault();
				pickAll();
			}
			return;
		}
		const page = Math.max(1, Math.floor(height / rowH) - 1);
		const keys: Record<string, () => void> = {
			ArrowDown: () => (openKey ? step(1) : moveTo(cursor + 1)),
			ArrowUp: () => (openKey ? step(-1) : moveTo(cursor - 1)),
			Home: () => moveTo(0),
			End: () => moveTo(rows.length - 1),
			PageDown: () => moveTo(cursor + page),
			PageUp: () => moveTo(cursor - page)
		};
		if (onup) keys.Backspace = onup;
		// Enter and Space belong to whatever button has the focus, unless it's a row.
		if (!el.matches?.('button, a, video, audio, summary, input') || el.closest('.row')) {
			keys.Enter = () => rows[cursor] && onopen(rows[cursor]);
			keys[' '] = () => rows[cursor] && toggle(cursor);
		}
		if (Object.hasOwn(keys, e.key)) {
			e.preventDefault();
			keys[e.key]();
		}
	}
</script>

<svelte:window onkeydown={onKey} />

{#snippet head(key: SortKey, label: string)}
	<button type="button" class="h {key}" aria-label="Sort by {label.toLowerCase()}" onclick={() => sortBy(key)}>
		{label}{#if sortKey === key && !(ranked && !clicked)}<span aria-hidden="true">{sortUp ? ' ↑' : ' ↓'}</span>{/if}
	</button>
{/snippet}

<div class="heads">
	<input type="checkbox" checked={allPicked} indeterminate={picked.size > 0 && !allPicked} onchange={pickAll} aria-label="Select all" />
	{@render head('name', 'Name')}{@render head('size', 'Size')}{@render head('kind', 'Type')}{@render head('mtime', 'Changed')}
</div>
<div
	class="list"
	bind:this={scroller}
	bind:clientHeight={height}
	onscroll={(e) => {
		top = e.currentTarget.scrollTop;
		scrolls.set(reset, top);
	}}
>
	{#if !rows.length}
		{@render empty()}
	{:else}
		<ul style:height="{rows.length * rowH}px" class:dim class:tall class:ranked>
			{#each shown as r, k (r.key)}
				{@const i = first + k}
				{@const e = r.entry}
				{@const s = sizes?.get(r.key)}
				{@const far = r.place && stateOf(r.place)}
				<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
				<li
					class="row"
					class:picked={picked.has(r.key)}
					class:cursor={cursor === i}
					class:open={openKey === r.key}
					class:off={!!e.locked}
					style:transform="translateY({i * rowH}px)"
					bind:offsetHeight={null, (h) => h && (rowH = h)}
					oncontextmenu={(ev) => {
						ev.preventDefault();
						cursor = i;
						onmenu(r, { x: ev.clientX, y: ev.clientY });
					}}
				>
					<label class="pick">
						<input
							type="checkbox"
							checked={picked.has(r.key)}
							disabled={!!e.locked}
							onclick={(ev) => {
								ev.preventDefault();
								toggle(i, ev.shiftKey);
							}}
							aria-label="Select {e.name}"
						/>
					</label>
					<button type="button" class="cells" title={e.locked ? `${e.name}: ${LOCKED[e.locked]}` : e.name} onclick={(ev) => click(ev, i)}>
						<FileIcon entry={e} />
						<span class="nm">
							<span class="n">
								<span class="t">{e.name}</span>
								{#if r.starred}<svg class="mark star" viewBox="0 0 24 24" width="13" height="13" role="img" aria-label="Starred"><path fill="currentColor" d="m12 3 2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 16.9l-5.4 2.9 1.1-6.1-4.5-4.3 6.1-.8z" /></svg>{/if}
								{#if r.shared}<svg class="mark" viewBox="0 0 24 24" width="13" height="13" role="img" aria-label="Has a link" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M10 14a4 4 0 0 0 6 .5l3-3a4 4 0 0 0-6-6l-1 1" /><path d="M14 10a4 4 0 0 0-6-.5l-3 3a4 4 0 0 0 6 6l1-1" /></svg>{/if}
								{#if far === 'finished'}<HowFar place={r.place} />{/if}
							</span>
							{#if extra}{@render extra(r)}{/if}
							<span class="under">
								{#if r.sub}<span class="sub">{r.sub}</span>
								{:else}<span class="sub phone">{[isDir(e) ? s && bytes(s.bytes) : bytes(e.size), when(e.mtime)].filter(Boolean).join(', ')}</span>{/if}
								{#if far === 'started'}<HowFar place={r.place} />{/if}
							</span>
						</span>
						<span class="size" class:partial={s?.partial}>
							{#if !isDir(e)}{bytes(e.size)}{:else if s}{s.partial ? '…' : ''}{bytes(s.bytes)}{/if}
							{#if bars && !e.locked}<span class="bar"><span style:width="{(sizeOf(r) / biggest) * 100}%"></span></span>{/if}
						</span>
						<span class="kind">{e.locked ? 'Closed' : e.type === 'link' ? 'Link' : isDir(e) ? 'Folder' : extOf(e.name) || 'File'}</span>
						<span class="mtime">{when(e.mtime)}</span>
					</button>
					<button
						type="button"
						class="more"
						aria-label="Actions for {e.name}"
						onclick={(ev) => {
							ev.stopPropagation();
							cursor = i;
							const b = ev.currentTarget.getBoundingClientRect();
							onmenu(r, { x: b.right - 180, y: b.bottom });
						}}>⋯</button
					>
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	button, input { font-family: var(--ui-font); }
	input[type='checkbox'] { accent-color: var(--mp-accent); width: 1rem; height: 1rem; margin: 0; }
	.heads { display: grid; grid-template-columns: 2.6rem minmax(0, 1fr) 9rem 5.5rem 7rem 2.4rem; align-items: center; border-bottom: 1px solid var(--mp-border); box-sizing: border-box; }
	.heads input { justify-self: center; }
	.h { padding: 0.45rem 0; border: 0; background: none; color: var(--mp-text-muted); font-size: 0.74rem; font-weight: 600; text-align: left; cursor: pointer; }
	.h:hover { color: var(--mp-text); }
	.h.size { text-align: right; padding-right: 1.4rem; }
	.list { flex: 1; min-height: 0; overflow: auto; }
	ul { position: relative; margin: 0; padding: 0; list-style: none; }
	ul.dim { opacity: 0.5; }
	.row { position: absolute; inset: 0 0 auto; height: 38px; box-sizing: border-box; display: grid; grid-template-columns: 2.6rem minmax(0, 1fr) 2.4rem; align-items: center; border-bottom: 1px solid var(--mp-border-subtle); }
	.tall .row { height: 54px; }
	.ranked .row { height: 72px; }
	.row:hover { background: var(--mp-bg-hover); }
	.row.open, .row.picked { background: var(--mp-bg-subtle); }
	.row.cursor { box-shadow: inset 3px 0 0 var(--mp-accent); }
	.row.off .cells { color: var(--mp-text-faint); }
	.pick { display: grid; place-items: center; height: 100%; cursor: pointer; }
	.cells { display: grid; grid-template-columns: auto minmax(0, 1fr) 9rem 5.5rem 7rem; align-items: center; height: 100%; padding: 0; border: 0; background: none; color: var(--mp-text); font-size: 0.84rem; text-align: left; cursor: pointer; }
	.nm { display: grid; min-width: 0; padding: 0 0.8rem 0 0.6rem; }
	.n { display: flex; align-items: center; gap: 0.35rem; min-width: 0; }
	.t, .sub { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.mark { flex: none; color: var(--mp-text-faint); }
	.mark.star { color: var(--mp-yellow); }
	.under { display: flex; align-items: center; gap: 0 0.8rem; min-width: 0; }
	.sub { font-size: 0.72rem; color: var(--mp-text-muted); }
	.sub.phone { display: none; }
	.size { text-align: right; padding-right: 1.4rem; font-variant-numeric: tabular-nums; }
	.cells .size { font-size: 0.8rem; color: var(--mp-text-body); }
	.cells .size.partial { color: var(--mp-text-faint); }
	.bar { display: block; height: 3px; margin-top: 3px; border-radius: 9px; background: var(--mp-bg-subtle); overflow: hidden; }
	.bar span { display: block; height: 100%; margin-left: auto; background: var(--mp-accent-secondary); }
	.cells .kind, .cells .mtime { font-size: 0.78rem; color: var(--mp-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.more { height: 100%; border: 0; background: none; color: var(--mp-text-faint); font-size: 1rem; cursor: pointer; }
	.more:hover { color: var(--mp-text); }
	@media (min-width: 861px) {
		/* One line a row: how far goes beside the name. */
		ul:not(.tall):not(.ranked) .nm { display: flex; align-items: center; gap: 0.8rem; }
	}
	@container files (max-width: 620px) {
		.heads { grid-template-columns: 2.6rem minmax(0, 1fr) 7rem 2.4rem; }
		.cells { grid-template-columns: auto minmax(0, 1fr) 7rem; }
		.kind, .mtime { display: none; }
	}
	@media (max-width: 860px) {
		.list { padding-bottom: 4.5rem; box-sizing: border-box; }
		.heads { grid-template-columns: 2.9rem auto auto auto; justify-content: start; gap: 0 1.1rem; }
		.h { padding: 0.55rem 0; }
		.h.size { padding-right: 0; }
		.h.mtime { display: block; }
		.row, .tall .row { height: 58px; grid-template-columns: 2.9rem minmax(0, 1fr) 2.9rem; }
		.ranked .row { height: 78px; }
		.cells { grid-template-columns: auto minmax(0, 1fr); font-size: 0.92rem; }
		.cells .size, .cells .kind, .cells .mtime { display: none; }
		.sub.phone { display: block; }
		.sub { font-size: 0.76rem; }
	}
</style>
