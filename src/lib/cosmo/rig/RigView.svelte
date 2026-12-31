<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { invalidateAll } from '$app/navigation';
	import FileList, { type Item } from '../FileList.svelte';
	import Menu from '../Menu.svelte';
	import { placeHere } from '../places.svelte';
	import CopyDialog from './CopyDialog.svelte';
	import FilePreview from './FilePreview.svelte';
	import { ask, RigError, seen } from './rigApi';
	import { apiUrl, bytes, count, isDir, join, jsonLines, nameOf, parentOf, toHash, type RigEntry, type RigPlace, type SortKey } from './paths';

	/** The rig's disks: read-only, and copying out of them. */
	let { path: target, places, toast }: { path: string; places: RigPlace[]; toast: (msg: string, kind?: 'ok' | 'err' | 'info') => void } = $props();

	/** The folder on screen; `target` may be a file in it. '' is the start page. */
	let path = $state('');
	let entries = $state.raw<RigEntry[]>([]);
	let truncated = $state(false);
	let loading = $state(false);
	let error = $state('');
	let preview = $state.raw<Item | null>(null);

	let query = $state('');
	let hidden = $state(false);
	let sortKey = $state<SortKey>('name');
	let sortUp = $state(true);
	const picked = new SvelteSet<string>();

	type Size = { bytes: number; files: number; skipped: number; partial?: boolean };
	const sizes = new SvelteMap<string, Size>();
	let measuring = $state('');
	let total = $state.raw<Size | null>(null);

	let hits = $state.raw<Item[] | null>(null);
	let searchInfo = $state({ running: false, scanned: 0, more: false, q: '' });

	let copying = $state.raw<string[] | null>(null);
	let menu = $state.raw<{ at: { x: number; y: number }; item: Item } | null>(null);
	let list = $state<ReturnType<typeof FileList>>();
	let work = new AbortController();
	onDestroy(() => work.abort());

	try {
		hidden = localStorage.getItem('rig-hidden') === '1';
	} catch {
		// private window
	}

	// Only when the address changes: `show` itself changes what it reads.
	$effect(() => {
		const to = target;
		untrack(() => void show(to));
	});

	const items = $derived.by((): Item[] => {
		const q = query.trim().toLowerCase();
		const here = hits ?? entries.filter((e) => (hidden || !e.name.startsWith('.')) && (!q || e.name.toLowerCase().includes(q))).map((entry) => ({ key: join(path, entry.name), entry }));
		return here.map((i) => ({ ...i, place: placeHere(i.key) }));
	});

	async function show(to: string) {
		// A file in the folder on screen (or in the search results) only changes the preview.
		if (to && path) {
			const known = items.find((r) => r.key === to) ?? (parentOf(to) === path ? entries.filter((e) => join(path, e.name) === to).map((entry) => ({ key: to, entry }))[0] : undefined);
			if (known && !isDir(known.entry)) {
				preview = known;
				return;
			}
		}
		stepped = false;
		if (to === path && !error) {
			preview = null;
			return;
		}
		work.abort();
		work = new AbortController();
		const { signal } = work;
		picked.clear();
		hits = null;
		searchInfo = { running: false, scanned: 0, more: false, q: '' };
		query = '';
		measuring = '';
		total = null;
		error = '';
		preview = null;
		path = to;
		entries = seen.get(to) ?? [];
		if (!to) return;
		loading = true;
		try {
			let d: { entries: RigEntry[]; truncated: boolean };
			try {
				d = await ask(apiUrl('list', {}, [to]), signal);
			} catch (err) {
				if (!(err instanceof RigError) || err.status !== 404 || signal.aborted) throw err;
				// Maybe an address straight to a file: open its folder with the file previewed.
				const one = await ask<{ entry: RigEntry }>(apiUrl('info', {}, [to]), signal);
				if (isDir(one.entry)) throw err;
				path = parentOf(to);
				d = await ask(apiUrl('list', {}, [path]), signal);
				preview = { key: to, entry: one.entry };
			}
			entries = d.entries;
			truncated = d.truncated;
			seen.set(path, d.entries);
		} catch (err) {
			if (!signal.aborted) {
				error = (err as Error).message;
				entries = [];
				// Access ran out while the page was open: show the way back in.
				if (err instanceof RigError && err.needs) void invalidateAll();
			}
		} finally {
			if (!signal.aborted) loading = false;
		}
	}

	const go = (p: string) => {
		location.hash = toHash({ at: 'rig', path: p });
	};
	const up = () => path && go(path === '/' ? '' : parentOf(path));
	/** Stepping through previews replaces the address, so Back leaves the folder instead of replaying each file. */
	function open(r: Item) {
		if (isDir(r.entry)) return go(r.key);
		if (preview) {
			history.replaceState(history.state, '', toHash({ at: 'rig', path: r.key }));
			preview = r;
		} else {
			stepped = true;
			go(r.key);
		}
	}
	/** The open preview has its own step in the history, so closing it is going back. */
	let stepped = false;
	function closePreview() {
		preview = null;
		if (stepped) history.back();
		else history.replaceState(history.state, '', toHash({ at: 'rig', path }));
	}

	const summary = $derived.by(() => {
		const files = items.filter((r) => !isDir(r.entry));
		const dirs = items.length - files.length;
		return [dirs && count(dirs, 'folder'), files.length && `${count(files.length, 'file')} (${bytes(files.reduce((n, r) => n + r.entry.size, 0))})`].filter(Boolean).join(', ') || 'Nothing here';
	});
	const hiddenCount = $derived(hits || hidden ? 0 : entries.filter((e) => e.name.startsWith('.')).length);

	function download(keys: string[]) {
		const one = keys.length === 1 ? (items.find((r) => r.key === keys[0]) ?? (preview?.key === keys[0] ? preview : undefined)) : undefined;
		const url = one && !isDir(one.entry) ? apiUrl('file', { download: '1' }, keys) : apiUrl('zip', {}, keys);
		// Browsers and Cloudflare refuse very long addresses.
		if (url.length > 8000) return toast('That’s too many to pick one by one. Download the folder they’re in instead.', 'info');
		const a = document.createElement('a');
		a.href = url;
		a.download = '';
		a.click();
	}
	async function copyPaths(paths: string[]) {
		await navigator.clipboard.writeText(paths.join('\n')).catch(() => {});
		toast(paths.length === 1 ? 'Path copied' : `${paths.length} paths copied`, 'ok');
	}

	// ---------------------------------------------------------------- long jobs
	async function lines<T>(url: string, signal: AbortSignal, each: (l: T) => void) {
		const res = await fetch(url, { signal });
		if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || 'The rig didn’t answer');
		let ended = false;
		for await (const l of jsonLines<T & { done?: boolean }>(res)) {
			each(l);
			ended = !!l.done;
		}
		if (!ended && !signal.aborted) throw new Error('The connection dropped before it finished');
	}
	function restart(): AbortSignal {
		work.abort();
		work = new AbortController();
		return work.signal;
	}

	async function measure() {
		const signal = restart();
		searchInfo.running = false;
		const at = path;
		measuring = 'Starting…';
		total = null;
		sortKey = 'size';
		sortUp = false;
		try {
			await lines<Size & { name?: string; done?: boolean }>(apiUrl('sizes', {}, [at]), signal, (l) => {
				if (l.done) total = l;
				else if (l.name) {
					sizes.set(join(at, l.name), l);
					measuring = `Measuring ${l.name}: ${count(l.files, 'file')}, ${bytes(l.bytes)}`;
				}
			});
		} catch (err) {
			if (!signal.aborted) toast((err as Error).message, 'err');
		} finally {
			if (!signal.aborted) measuring = '';
		}
	}
	function stopWork() {
		work.abort();
		measuring = '';
		searchInfo.running = false;
	}

	async function searchInside() {
		const q = query.trim();
		if (!q) return;
		const signal = restart();
		measuring = '';
		picked.clear();
		const found: Item[] = [];
		hits = [];
		searchInfo = { running: true, scanned: 0, more: false, q };
		let painted = 0;
		try {
			await lines<{ hit?: RigEntry & { path: string }; scanned?: number; more?: boolean; done?: boolean }>(apiUrl('search', { q, hidden: hidden ? '1' : '' }, [path || '/']), signal, (l) => {
				if (l.hit) found.push({ key: l.hit.path, entry: l.hit, sub: parentOf(l.hit.path) });
				if (l.scanned !== undefined) searchInfo.scanned = l.scanned;
				if (l.done) searchInfo.more = !!l.more;
				if (l.done || Date.now() - painted > 200) {
					painted = Date.now();
					hits = [...found];
				}
			});
		} catch (err) {
			if (!signal.aborted) toast((err as Error).message, 'err');
		} finally {
			if (!signal.aborted) searchInfo.running = false;
		}
	}
	function clearSearch() {
		if (searchInfo.running) stopWork();
		hits = null;
		query = '';
	}

	let searchBox = $state<HTMLInputElement | null>(null);
	function onKey(e: KeyboardEvent) {
		if (copying || menu || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
		if (e.key === 'Escape') {
			if (preview) closePreview();
			else if (picked.size) picked.clear();
			else if (hits || query) clearSearch();
			else return;
		} else if ((e.target as HTMLElement).matches('input, select, textarea')) return;
		else if (e.key === '/') searchBox?.focus();
		else if (e.key === '.') setHidden(!hidden);
		else return;
		e.preventDefault();
	}
	function setHidden(on: boolean) {
		hidden = on;
		try {
			localStorage.setItem('rig-hidden', on ? '1' : '0');
		} catch {
			// private window
		}
	}


	const crumbs = $derived.by(() => {
		const home = places.filter((p) => p.path !== '/' && (path === p.path || path.startsWith(`${p.path}/`))).sort((a, b) => b.path.length - a.path.length)[0];
		const base = home?.path ?? '/';
		const rest = path.slice(base === '/' ? 1 : base.length + 1).split('/').filter(Boolean);
		return [{ name: home?.label ?? 'System', path: base }, ...rest.map((name, i) => ({ name, path: join(base, rest.slice(0, i + 1).join('/')) }))];
	});
</script>

<svelte:window onkeydown={onKey} />

<div class="cv" class:has-pane={!!preview}>
	<div class="cv-main">
		{#if !path}
			<div class="cv-scroll">
				<div class="places">
					{#each places as p (p.path)}
						<button type="button" class="place" disabled={!p.online} onclick={() => go(p.path)}>
							<strong>{p.label}</strong>
							{#if p.note}<span>{p.note}</span>{/if}
							{#if p.online}
								<span class="meter"><span style:width="{(p.used / p.size) * 100}%"></span></span>
								<span>{bytes(p.used)} used of {bytes(p.size)}</span>
							{:else}
								<span>Not mounted. On the rig: systemctl status {p.path.slice(1).replaceAll('/', '-')}.mount</span>
							{/if}
						</button>
					{/each}
				</div>
			</div>
		{:else}
			<div class="cv-tools">
				<nav class="cv-crumbs" aria-label="Path">
					<button type="button" class="cv-up" onclick={up} aria-label="Up one folder" title="Up (Backspace)">↑</button>
					<ol>
						{#each crumbs as c, i (c.path)}
							<li><button type="button" onclick={() => go(c.path)} aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{c.name}</button></li>
						{/each}
					</ol>
					<button type="button" class="cv-ghost" onclick={() => copyPaths([path])}>Copy path</button>
				</nav>
				<form class="cv-search" onsubmit={(e) => (e.preventDefault(), searchInside())}>
					<input bind:this={searchBox} bind:value={query} oninput={() => { if (hits) { if (searchInfo.running) stopWork(); hits = null; } }} type="search" placeholder="Filter, or Enter to search inside" aria-label="Filter this folder, or press Enter to search inside it" autocapitalize="off" autocomplete="off" spellcheck="false" />
				</form>
				<div class="cv-acts">
					<button type="button" class="cv-btn" onclick={measure} disabled={!!measuring || !!hits} title="Add up what's in each folder">Measure folders</button>
					<button type="button" class="cv-btn" onclick={() => download([path])} disabled={path === '/'} title="Everything in this folder, as a zip">Download all</button>
					<label class="cv-check"><input type="checkbox" checked={hidden} onchange={(e) => setHidden(e.currentTarget.checked)} /> Hidden</label>
				</div>
			</div>

			{#if measuring || searchInfo.running}
				<div class="cv-job"><span>{measuring || `Searching for "${searchInfo.q}": ${searchInfo.scanned.toLocaleString()} looked at, ${hits?.length ?? 0} found`}</span><button type="button" onclick={stopWork}>Stop</button></div>
			{:else if hits}
				<div class="cv-job"><span>{hits.length ? `${searchInfo.more ? 'First ' : ''}${count(hits.length, 'match', 'matches')} for "${searchInfo.q}"` : `Nothing called "${searchInfo.q}" in here`}</span><button type="button" onclick={clearSearch}>Clear</button></div>
			{:else if total}
				<div class="cv-job"><span>{bytes(total.bytes)} in {count(total.files, 'file')}.{#if total.skipped}&nbsp;{count(total.skipped, 'folder')} couldn't be read, so the real total is higher.{/if}</span></div>
			{/if}

			<FileList
				bind:this={list}
				bind:sortKey
				bind:sortUp
				{items}
				{picked}
				{sizes}
				bars={(!!total || !!measuring) && !hits}
				tall={!!hits}
				dim={loading}
				openKey={preview?.key}
				active={!copying && !menu}
				reset={path}
				onopen={open}
				onmenu={(item, at) => (menu = { item, at })}
				onup={up}
			>
				{#snippet empty()}
					{#if !searchInfo.running && !hits}
						<p class="cv-msg">{error || (loading ? 'Loading…' : query ? 'Nothing here matches. Press Enter to search the folders inside.' : hiddenCount ? 'Only hidden files here.' : 'This folder is empty.')}</p>
					{/if}
				{/snippet}
			</FileList>

			<div class="cv-status">
				{#if picked.size}
					<strong>{picked.size.toLocaleString()} selected</strong>
					<button type="button" class="cv-btn main" onclick={() => download([...picked])}>Download</button>
					<button type="button" class="cv-btn" onclick={() => (copying = [...picked])}>Copy to Cosmo</button>
					<button type="button" class="cv-btn opt" onclick={() => copyPaths([...picked])}>Copy paths</button>
					<button type="button" class="cv-btn" onclick={() => picked.clear()}>Clear</button>
				{:else}
					<span>{error || (loading && !items.length) ? '' : summary}{#if hiddenCount}, {hiddenCount} hidden{/if}{#if truncated}. Only the first {entries.length.toLocaleString()} are shown{/if}</span>
				{/if}
			</div>
		{/if}
	</div>

	{#if preview}
		{@const p = preview}
		<div class="cv-pane">
			<FilePreview
				entry={p.entry}
				src={apiUrl('file', { v: String(p.entry.mtime) }, [p.key])}
				where={parentOf(p.key)}
				copies={p.key}
				onclose={closePreview}
				onstep={(by) => list?.step(by)}
			>
				{#snippet actions()}
					{#if !p.entry.locked && p.entry.type !== 'other'}
						<button type="button" class="cv-btn main" onclick={() => download([p.key])}>Download</button>
						<button type="button" class="cv-btn" onclick={() => (copying = [p.key])}>Copy to Cosmo</button>
					{/if}
				{/snippet}
			</FilePreview>
		</div>
	{/if}
</div>

{#if menu}
	{@const r = menu.item}
	<Menu at={menu.at} title={r.entry.name} onclose={() => (menu = null)}>
		<button type="button" role="menuitem" onclick={() => open(r)}>{isDir(r.entry) ? 'Open' : 'Preview'}</button>
		{#if hits}<button type="button" role="menuitem" onclick={() => go(parentOf(r.key))}>Open its folder</button>{/if}
		{#if !r.entry.locked && r.entry.type !== 'other'}
			<button type="button" role="menuitem" onclick={() => download([r.key])}>{isDir(r.entry) ? 'Download as zip' : 'Download'}</button>
			<button type="button" role="menuitem" onclick={() => (copying = [r.key])}>Copy to Cosmo</button>
		{/if}
		<button type="button" role="menuitem" onclick={() => copyPaths([r.key])}>Copy path</button>
	</Menu>
{/if}
{#if copying}<CopyDialog paths={copying} onclose={() => (copying = null)} />{/if}

<style>
	.places { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 0.8rem; padding-top: 0.8rem; }
	.place { display: grid; gap: 0.35rem; padding: 1.1rem; border: 1px solid var(--mp-border); border-radius: var(--r-md); background: var(--mp-bg-elevated); color: var(--mp-text-muted); font-size: 0.8rem; text-align: left; cursor: pointer; align-content: start; }
	.place:hover:enabled { border-color: var(--mp-accent-secondary); }
	.place:disabled { opacity: 0.55; cursor: default; }
	.place strong { font-size: 1rem; color: var(--mp-text); }
	.meter { height: 6px; margin-top: 0.4rem; border-radius: 999px; background: var(--mp-bg-subtle); overflow: hidden; }
	.meter span { display: block; height: 100%; background: var(--hot); }
</style>
