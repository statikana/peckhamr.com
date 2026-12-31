<script lang="ts">
	import { numberIn, sortRows, type Table } from './table';

	/** A click on a column sorts it up, then down, then back to the file's order. */
	let { table, full = false }: { table: Table; full?: boolean } = $props();

	const STEP = 500;
	let sort = $state<{ column: number; down: boolean } | null>(null);
	let shown = $state(STEP);

	const rows = $derived(sort ? sortRows(table.rows, sort.column, sort.down) : table.rows);
	const columns = $derived(Array.from({ length: table.columns }, (_, i) => table.head?.[i]?.trim() || `Column ${i + 1}`));

	function by(column: number) {
		sort = sort?.column !== column ? { column, down: false } : sort.down ? null : { column, down: true };
	}
</script>

<div class="scroll" class:full>
	<table>
		<thead>
			<tr>
				{#each columns as name, i}
					{@const on = sort?.column === i ? sort : null}
					<th aria-sort={on ? (on.down ? 'descending' : 'ascending') : undefined}>
						<button type="button" onclick={() => by(i)} title="Sort">{name}<span aria-hidden="true">{on ? (on.down ? '↓' : '↑') : ''}</span></button>
					</th>
				{/each}
			</tr>
		</thead>
		<tbody>
			{#each rows.slice(0, shown) as row}
				<tr>{#each columns as _, i}<td class:n={numberIn(row[i] ?? '') !== null}>{row[i] ?? ''}</td>{/each}</tr>
			{/each}
		</tbody>
	</table>
</div>
<p>
	{rows.length.toLocaleString()} {rows.length === 1 ? 'row' : 'rows'}{#if rows.length > shown}, the first {shown.toLocaleString()} shown. <button type="button" class="more" onclick={() => (shown += STEP)}>Show more</button>{/if}
</p>

<style>
	.scroll { width: fit-content; max-width: 100%; box-sizing: border-box; overflow: auto; max-height: 65dvh; border: 1px solid var(--mp-border); border-radius: var(--r-sm); }
	.scroll.full { max-height: calc(100dvh - 9rem); }
	table { border-collapse: separate; border-spacing: 0; font: 0.78rem/1.45 var(--ui-font); color: var(--mp-text-body); }
	th { position: sticky; top: 0; padding: 0; background: var(--mp-bg-subtle); border-bottom: 1px solid var(--mp-border); }
	th button { width: 100%; padding: 0.5rem 0.7rem; border: 0; background: none; cursor: pointer; text-align: left; white-space: nowrap; font: 600 0.78rem var(--ui-font); color: var(--mp-text); }
	th button:hover { background: var(--mp-bg-hover); }
	th span { display: inline-block; width: 1em; margin-left: 0.25em; color: var(--mp-accent); }
	td { padding: 0.35rem 0.7rem; max-width: 24rem; vertical-align: top; white-space: pre-wrap; overflow-wrap: break-word; border-bottom: 1px solid var(--mp-border-subtle); }
	td.n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
	p { margin: 0.6rem 0 0; font: 0.76rem var(--ui-font); color: var(--mp-text-muted); }
	.more { border: 0; padding: 0; background: none; font: inherit; color: var(--mp-accent); cursor: pointer; }
</style>
