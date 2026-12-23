<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { bytes, count, jsonLines, nameOf } from './paths';

	let { paths, onclose }: { paths: string[]; onclose: () => void } = $props();

	type Line = { total?: number; bytes?: number; copied?: number; name?: string; done?: boolean; skipped?: string[]; error?: string };
	let folders = $state<Array<{ id: string; label: string }>>([]);
	let target = $state('');
	let phase = $state<'pick' | 'run' | 'done'>('pick');
	let error = $state('');
	let total = $state({ files: 0, bytes: 0 });
	let now = $state({ files: 0, bytes: 0, name: '' });
	let skipped = $state<string[]>([]);
	let stop: AbortController | null = null;
	let box = $state<HTMLDialogElement | null>(null);

	onMount(async () => {
		box?.showModal();
		try {
			const d = await (await fetch('/cosmo/api?action=list')).json();
			const all: Array<{ id: string; parent_id: string; name: string }> = d.all_folders ?? [];
			const byId = new Map(all.map((f) => [f.id, f]));
			const label = (id: string, depth = 0): string => {
				const f = byId.get(id);
				return !f || depth > 30 ? '' : `${label(f.parent_id, depth + 1)}/${f.name}`;
			};
			folders = all.map((f) => ({ id: f.id, label: label(f.id).slice(1) })).sort((a, b) => a.label.localeCompare(b.label));
		} catch {
			error = 'Could not load your Cosmo folders. My Drive still works.';
		}
	});
	onDestroy(() => stop?.abort());

	async function run() {
		phase = 'run';
		error = '';
		stop = new AbortController();
		try {
			const res = await fetch('/cosmo/rig/api', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'copy', paths: $state.snapshot(paths), folder_id: target }),
				signal: stop.signal
			});
			if (!res.ok) throw new Error((await res.json()).error);
			for await (const l of jsonLines<Line>(res)) {
				if (l.error) throw new Error(l.error);
				if (l.total !== undefined) total = { files: l.total, bytes: l.bytes ?? 0 };
				else now = { files: l.copied ?? 0, bytes: l.bytes ?? 0, name: l.name ?? '' };
				if (l.done) {
					skipped = l.skipped ?? [];
					phase = 'done';
				}
			}
			if (phase !== 'done') throw new Error('The connection dropped before the copy finished');
		} catch (err) {
			error = stop.signal.aborted ? `Stopped. ${count(now.files, 'file')} already copied.` : (err as Error).message;
			phase = 'pick';
		}
	}
</script>

<dialog bind:this={box} oncancel={(e) => phase === 'run' && e.preventDefault()} {onclose}>
	<h2>Copy to Cosmo</h2>
	<p class="what">{paths.length === 1 ? nameOf(paths[0]) : count(paths.length, 'item')}</p>
	{#if phase === 'pick'}
		<label>
			Into
			<select bind:value={target}>
				<option value="">My Drive</option>
				{#each folders as f (f.id)}<option value={f.id}>{f.label}</option>{/each}
			</select>
		</label>
		{#if error}<p class="err">{error}</p>{/if}
		<div class="acts">
			<button type="button" class="btn" onclick={() => box?.close()}>Cancel</button>
			<button type="button" class="btn main" onclick={run}>Copy</button>
		</div>
	{:else if phase === 'run'}
		<div class="meter"><div style:width="{total.bytes ? (now.bytes / total.bytes) * 100 : 0}%"></div></div>
		<p class="small">{total.files ? `${now.files.toLocaleString()} of ${count(total.files, 'file')}, ${bytes(now.bytes)} of ${bytes(total.bytes)}` : 'Looking through the files…'}</p>
		<p class="small faint">{now.name}</p>
		<div class="acts"><button type="button" class="btn" onclick={() => stop?.abort()}>Stop</button></div>
	{:else}
		<p>Copied {count(now.files, 'file')} ({bytes(now.bytes)}).</p>
		{#if skipped.length}
			<details>
				<summary>{count(skipped.length, 'item')} left out (links, locked or unreadable)</summary>
				<ul>{#each skipped as s (s)}<li>{s}</li>{/each}</ul>
			</details>
		{/if}
		<div class="acts">
			<a class="btn" href="/cosmo/">Open Cosmo</a>
			<button type="button" class="btn main" onclick={() => box?.close()}>Done</button>
		</div>
	{/if}
</dialog>

<style>
	dialog { width: min(25rem, calc(100vw - 2rem)); box-sizing: border-box; padding: 1.3rem; border: 1px solid var(--mp-border); border-radius: var(--r-md); background: var(--mp-bg-elevated); color: var(--mp-text-body); font: 0.86rem var(--ui-font); }
	dialog::backdrop { background: rgba(20, 14, 26, 0.45); }
	h2 { margin: 0; font: 600 1.05rem var(--ui-font); color: var(--mp-text); }
	.what { margin: 0.2rem 0 1rem; color: var(--mp-text-muted); overflow-wrap: anywhere; }
	label { display: grid; gap: 0.35rem; font-weight: 600; }
	select { width: 100%; padding: 0.55rem; border-radius: var(--r-sm); border: 1px solid var(--mp-border-strong); background: var(--mp-bg); color: var(--mp-text); font: 1rem var(--ui-font); }
	.meter { height: 8px; border-radius: 999px; background: var(--mp-bg-subtle); overflow: hidden; }
	.meter div { height: 100%; background: var(--grad); }
	.small { margin: 0.5rem 0 0; font-size: 0.78rem; overflow-wrap: anywhere; min-height: 1.1em; }
	.faint { color: var(--mp-text-muted); }
	.err { color: var(--mp-red); }
	details { margin: 0.6rem 0; }
	ul { max-height: 9rem; overflow: auto; margin: 0.4rem 0; padding-left: 1rem; font-size: 0.74rem; overflow-wrap: anywhere; }
	.acts { display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: 1.1rem; }
	.btn { padding: 0.55rem 1rem; border-radius: var(--r-sm); border: 1px solid var(--mp-border-strong); background: none; color: var(--mp-text); font: 600 0.82rem var(--ui-font); text-decoration: none; cursor: pointer; }
	.btn.main { background: var(--mp-btn-bg); color: var(--mp-btn-fg); border-color: var(--mp-btn-bg); }
</style>
