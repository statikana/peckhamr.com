<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { invalidateAll } from '$app/navigation';
	import SiteBar from '../../../lib/bloom/SiteBar.svelte';
	import DriveAuthGate from '../../../lib/cosmo/DriveAuthGate.svelte';
	import CopyDialog from '../../../lib/cosmo/rig/CopyDialog.svelte';
	import FileIcon from '../../../lib/cosmo/rig/FileIcon.svelte';
	import FilePreview from '../../../lib/cosmo/rig/FilePreview.svelte';
	import OutsideSwitch from '../../../lib/cosmo/rig/OutsideSwitch.svelte';
	import TreeNode from '../../../lib/cosmo/rig/TreeNode.svelte';
	import { extOf } from '../../../lib/cosmo/rig/fileTypes';
	import {
		apiUrl, bytes, count, fromHash, isDir, join, jsonLines, LOCKED, nameOf, parentOf, sortRows, toHash, when,
		type RigEntry, type RigPlace, type Row, type SortKey
	} from '../../../lib/cosmo/rig/paths';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const access = $derived(data.access);

	/** '' is the start page with the disks. */
	let path = $state('');
	let entries = $state.raw<RigEntry[]>([]);
	let truncated = $state(false);
	let loading = $state(false);
	let error = $state('');
	let places = $state.raw<RigPlace[]>([]);
	let preview = $state.raw<Row | null>(null);

	let query = $state('');
	let hidden = $state(false);
	let sortKey = $state<SortKey>('name');
	let sortUp = $state(true);
	const picked = new SvelteSet<string>();
	let anchor = -1;
	let cursor = $state(-1);

	type Size = { bytes: number; files: number; skipped: number; partial?: boolean };
	const sizes = new SvelteMap<string, Size>();
	let measuring = $state('');
	let total = $state.raw<Size | null>(null);

	let hits = $state.raw<Row[] | null>(null);
	let searchInfo = $state({ running: false, scanned: 0, more: false, q: '' });

	let drawer = $state(false);
	let copying = $state.raw<string[] | null>(null);
	let menu = $state.raw<{ x: number; y: number; row: Row } | null>(null);
	let toast = $state('');

	// ---------------------------------------------------------------- loading
	const cache = new Map<string, RigEntry[]>();
	const scrolls = new Map<string, number>();
	let work = new AbortController();

	async function ask<T>(url: string, signal?: AbortSignal): Promise<T> {
		const res = await fetch(url, { signal });
		const d = await res.json().catch(() => ({ error: 'The rig didn’t answer. It may be off or restarting.' }));
		if (!res.ok) {
			// Access ran out while the page was open: show the way back in.
			if (d.needs) void invalidateAll();
			throw Object.assign(new Error(d.error || 'Something went wrong'), { status: res.status });
		}
		return d as T;
	}
	/** For the tree, which is happy with a list from a moment ago. */
	async function loadEntries(p: string): Promise<RigEntry[]> {
		const had = cache.get(p);
		if (had) return had;
		const d = await ask<{ entries: RigEntry[] }>(apiUrl('list', {}, [p]));
		cache.set(p, d.entries);
		return d.entries;
	}

	async function show(target: string) {
		// A file in the folder on screen (or in the search results) only changes the preview.
		if (target && path) {
			const known = rows.find((r) => r.path === target) ?? (parentOf(target) === path ? entries.map((e) => ({ path: join(path, e.name), entry: e })).find((r) => r.path === target) : undefined);
			if (known && !isDir(known.entry)) {
				preview = known;
				return;
			}
		}
		if (target === path && !error) {
			preview = null;
			return;
		}
		work.abort();
		work = new AbortController();
		const { signal } = work;
		if (scroller) scrolls.set(path, scroller.scrollTop);
		picked.clear();
		hits = null;
		searchInfo = { running: false, scanned: 0, more: false, q: '' };
		query = '';
		measuring = '';
		total = null;
		error = '';
		cursor = anchor = -1;
		preview = null;
		drawer = false;
		path = target;
		entries = cache.get(target) ?? [];
		if (!target) {
			await loadPlaces();
			return;
		}
		loading = true;
		try {
			let d: { entries: RigEntry[]; truncated: boolean };
			try {
				d = await ask(apiUrl('list', {}, [target]), signal);
			} catch (err) {
				if ((err as { status?: number }).status !== 404 || signal.aborted) throw err;
				// Maybe a link straight to a file: open its folder with the file previewed.
				const one = await ask<{ entry: RigEntry }>(apiUrl('info', {}, [target]), signal);
				if (isDir(one.entry)) throw err;
				path = parentOf(target);
				d = await ask(apiUrl('list', {}, [path]), signal);
				preview = { path: target, entry: one.entry };
			}
			entries = d.entries;
			truncated = d.truncated;
			cache.set(path, d.entries);
			await tick();
			if (scroller) scroller.scrollTop = scrolls.get(path) ?? 0;
		} catch (err) {
			if (!signal.aborted) {
				error = (err as Error).message;
				entries = [];
			}
		} finally {
			if (!signal.aborted) loading = false;
		}
	}
	async function loadPlaces() {
		try {
			places = (await ask<{ places: RigPlace[] }>(apiUrl('places'))).places;
		} catch (err) {
			error = (err as Error).message;
		}
	}

	const go = (p: string) => {
		if (toHash(p) === location.hash) void show(p);
		else location.hash = p ? toHash(p) : '#';
	};
	/** Stepping through previews replaces the address, so Back leaves the folder instead of replaying each file. */
	function openRow(r: Row) {
		if (r.entry.locked && isDir(r.entry)) return flash(LOCKED[r.entry.locked]);
		if (isDir(r.entry)) return go(r.path);
		if (preview) {
			history.replaceState(history.state, '', toHash(r.path));
			preview = r;
		} else go(r.path);
	}
	function closePreview() {
		preview = null;
		history.replaceState(history.state, '', toHash(path));
	}

	onMount(() => {
		if (!access.allowed) return;
		hidden = localStorage.getItem('rig-hidden') === '1';
		const onHash = () => void show(fromHash(location.hash));
		window.addEventListener('hashchange', onHash);
		void loadPlaces();
		void show(fromHash(location.hash));
		return () => {
			window.removeEventListener('hashchange', onHash);
			work.abort();
		};
	});

	// ---------------------------------------------------------------- rows
	const sizeOf = (r: Row) => sizes.get(r.path)?.bytes ?? r.entry.size;
	const visible = $derived.by(() => {
		const q = query.trim().toLowerCase();
		return entries.filter((e) => (hidden || !e.name.startsWith('.')) && (!q || hits || e.name.toLowerCase().includes(q)));
	});
	const rows = $derived(sortRows(hits ?? visible.map((entry) => ({ path: join(path, entry.name), entry })), sortKey, sortUp, sizeOf, extOf));
	const biggest = $derived(Math.max(1, ...(sortKey === 'size' || total ? rows.slice(0, 5000).map(sizeOf) : [1])));
	const summary = $derived.by(() => {
		const dirs = rows.filter((r) => isDir(r.entry)).length;
		const files = rows.length - dirs;
		return [dirs && count(dirs, 'folder'), files && `${count(files, 'file')} (${bytes(rows.reduce((n, r) => n + (isDir(r.entry) ? 0 : r.entry.size), 0))})`].filter(Boolean).join(', ') || 'Nothing here';
	});
	const hiddenCount = $derived(hits ? 0 : hidden ? 0 : entries.filter((e) => e.name.startsWith('.')).length);

	// Only the rows on screen are in the page: some folders hold tens of thousands.
	let scroller = $state<HTMLElement | null>(null);
	let top = $state(0);
	let height = $state(800);
	let rowH = $state(38);
	const first = $derived(Math.max(0, Math.floor(top / rowH) - 8));
	const shown = $derived(rows.slice(first, first + Math.ceil(height / rowH) + 16));

	function sortBy(key: SortKey) {
		if (sortKey === key) sortUp = !sortUp;
		else {
			sortKey = key;
			sortUp = key === 'name' || key === 'kind';
		}
	}

	// ---------------------------------------------------------------- picking
	function toggle(i: number, range = false) {
		const p = rows[i].path;
		if (range && anchor >= 0) {
			for (let j = Math.min(anchor, i); j <= Math.max(anchor, i); j++) if (!rows[j].entry.locked) picked.add(rows[j].path);
		} else if (picked.has(p)) picked.delete(p);
		else if (!rows[i].entry.locked) picked.add(p);
		anchor = i;
	}
	function clickRow(e: MouseEvent, i: number) {
		cursor = i;
		if (e.ctrlKey || e.metaKey || e.shiftKey) {
			e.preventDefault();
			toggle(i, e.shiftKey);
		} else openRow(rows[i]);
	}
	const pickable = $derived(rows.filter((r) => !r.entry.locked));
	const allPicked = $derived(pickable.length > 0 && picked.size >= pickable.length);
	function pickAll() {
		if (allPicked) picked.clear();
		else for (const r of pickable) picked.add(r.path);
	}

	function download(paths: string[]) {
		const one = paths.length === 1 ? rows.find((r) => r.path === paths[0]) ?? (preview?.path === paths[0] ? preview : undefined) : undefined;
		const url = one && !isDir(one.entry) ? apiUrl('file', { download: '1' }, paths) : apiUrl('zip', {}, paths);
		// Browsers and Cloudflare refuse very long addresses.
		if (url.length > 8000) return flash('That’s too many to pick one by one. Download the folder they’re in instead.');
		const a = document.createElement('a');
		a.href = url;
		a.download = '';
		a.click();
	}
	async function copyPaths(paths: string[]) {
		await navigator.clipboard.writeText(paths.join('\n')).catch(() => {});
		flash(paths.length === 1 ? 'Path copied' : `${paths.length} paths copied`);
	}
	let toastTimer: ReturnType<typeof setTimeout>;
	function flash(msg: string) {
		toast = msg;
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => (toast = ''), 3000);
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
			if (!signal.aborted) flash((err as Error).message);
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
		cursor = -1;
		const found: Row[] = [];
		hits = [];
		searchInfo = { running: true, scanned: 0, more: false, q };
		let painted = 0;
		try {
			await lines<{ hit?: RigEntry & { path: string }; scanned?: number; more?: boolean; done?: boolean }>(apiUrl('search', { q, hidden: hidden ? '1' : '' }, [path || '/']), signal, (l) => {
				if (l.hit) found.push({ path: l.hit.path, entry: l.hit });
				if (l.scanned !== undefined) searchInfo.scanned = l.scanned;
				if (l.done) searchInfo.more = !!l.more;
				if (l.done || Date.now() - painted > 200) {
					painted = Date.now();
					hits = [...found];
				}
			});
		} catch (err) {
			if (!signal.aborted) flash((err as Error).message);
		} finally {
			if (!signal.aborted) searchInfo.running = false;
		}
	}
	function clearSearch() {
		if (searchInfo.running) stopWork();
		hits = null;
		query = '';
	}

	// ---------------------------------------------------------------- keyboard
	let searchBox = $state<HTMLInputElement | null>(null);
	function moveTo(i: number) {
		if (!rows.length) return;
		cursor = Math.max(0, Math.min(rows.length - 1, i));
		const y = cursor * rowH;
		if (scroller && y < scroller.scrollTop) scroller.scrollTop = y;
		else if (scroller && y + rowH > scroller.scrollTop + height) scroller.scrollTop = y + rowH - height;
	}
	function step(by: 1 | -1) {
		const at = preview ? rows.findIndex((r) => r.path === preview!.path) : cursor;
		for (let i = at + by; i >= 0 && i < rows.length; i += by) {
			if (isDir(rows[i].entry)) continue;
			moveTo(i);
			openRow(rows[i]);
			return;
		}
	}
	function onKey(e: KeyboardEvent) {
		if (!access.allowed || copying || e.altKey) return;
		const el = e.target as HTMLElement;
		const typing = el.matches('input, select, textarea');
		if (e.key === 'Escape') {
			if (menu) menu = null;
			else if (drawer) drawer = false;
			else if (preview) closePreview();
			else if (picked.size) picked.clear();
			else if (hits || query) clearSearch();
			else return;
			return e.preventDefault();
		}
		if (typing || e.ctrlKey || e.metaKey) {
			if ((e.ctrlKey || e.metaKey) && e.key === 'a' && !typing && path) {
				e.preventDefault();
				pickAll();
			}
			return;
		}
		const onButton = el.matches('button, a, video, audio, summary') && !el.closest('.row');
		const keys: Record<string, () => void> = {
			ArrowDown: () => (preview ? step(1) : moveTo(cursor + 1)),
			ArrowUp: () => (preview ? step(-1) : moveTo(cursor - 1)),
			Home: () => moveTo(0),
			End: () => moveTo(rows.length - 1),
			PageDown: () => moveTo(cursor + Math.floor(height / rowH)),
			PageUp: () => moveTo(cursor - Math.floor(height / rowH)),
			Backspace: () => path && go(path === '/' ? '' : parentOf(path)),
			'/': () => searchBox?.focus(),
			'.': () => setHidden(!hidden)
		};
		if (!onButton) {
			keys.Enter = () => cursor >= 0 && rows[cursor] && openRow(rows[cursor]);
			keys[' '] = () => cursor >= 0 && rows[cursor] && toggle(cursor);
		}
		if (Object.hasOwn(keys, e.key)) {
			e.preventDefault();
			keys[e.key]();
		}
	}
	function setHidden(on: boolean) {
		hidden = on;
		localStorage.setItem('rig-hidden', on ? '1' : '0');
	}

	const crumbs = $derived.by(() => {
		const home = places.filter((p) => p.path !== '/' && (path === p.path || path.startsWith(`${p.path}/`))).sort((a, b) => b.path.length - a.path.length)[0];
		const base = home?.path ?? '/';
		const rest = path.slice(base === '/' ? 1 : base.length + 1).split('/').filter(Boolean);
		return [{ name: home?.label ?? 'System', path: base }, ...rest.map((name, i) => ({ name, path: join(base, rest.slice(0, i + 1).join('/')) }))];
	});
</script>

<svelte:head><title>{path ? nameOf(path) : 'Rig files'}</title></svelte:head>
<svelte:window onkeydown={onKey} onclick={() => (menu = null)} />

{#snippet placeCard(p: RigPlace)}
	<button type="button" class="place" disabled={!p.online} onclick={() => go(p.path)}>
		<strong>{p.label}</strong>
		{#if p.note}<span>{p.note}</span>{/if}
		{#if p.online}
			<span class="meter"><span style:width="{(p.used / p.size) * 100}%"></span></span>
			<span>{bytes(p.used)} used of {bytes(p.size)}</span>
		{:else}
			<span>Not mounted</span>
		{/if}
	</button>
{/snippet}

{#snippet head(key: SortKey, label: string)}
	<button type="button" class="h {key}" aria-label="Sort by {label.toLowerCase()}" onclick={() => sortBy(key)}>
		{label}{#if sortKey === key}<span aria-hidden="true">{sortUp ? ' ↑' : ' ↓'}</span>{/if}
	</button>
{/snippet}

<div class="app" class:gate={!access.allowed}>
	<SiteBar title="Rig" accent="files" flush>
		{#if access.allowed}
			<button type="button" class="bar-btn places-btn" onclick={() => (drawer = !drawer)} aria-expanded={drawer}>Disks</button>
			<a class="bar-btn" href="/cosmo/">Cosmo Drive</a>
		{/if}
	</SiteBar>

	{#if !access.allowed}
		{#if access.needs === 'sign-in'}
			<DriveAuthGate nextPath="/cosmo/rig/" oauthConfigured={{ google: false, github: false }} onAuthenticated={() => location.reload()} />
		{:else}
			<main class="card">
				{#if access.needs === 'tailscale'}
					<h1>Open this over Tailscale</h1>
					<p>The rig's files are closed to the open internet. On a device with Tailscale connected, use the button.</p>
					{#if access.tailnetUrl}<a class="btn main" href="{access.tailnetUrl}/cosmo/rig/">Open over Tailscale</a>{/if}
					<p class="small">On a device without Tailscale: first go there on one that has it, and choose "Allow for 12 hours". Then come back here.</p>
				{:else if access.needs === 'fresh-sign-in'}
					<h1>Sign in again</h1>
					<p>Outside access is on, but it needs a Google or GitHub sign-in from the last 12 hours, with your main account.</p>
					<div class="row-btns">
						<a class="btn main" href="/api/auth?action=login&provider=google&select=1&next={encodeURIComponent('/cosmo/rig/')}">Continue with Google</a>
						<a class="btn" href="/api/auth?action=login&provider=github&next={encodeURIComponent('/cosmo/rig/')}">Continue with GitHub</a>
					</div>
				{:else}
					<h1>Not for this account</h1>
					<p>The rig's files are only for the site's owner.</p>
				{/if}
				<p class="small"><a href="/cosmo/">Back to Cosmo Drive</a></p>
			</main>
		{/if}
	{:else}
		<div class="work" class:has-preview={!!preview}>
			{#if drawer}<button type="button" class="shade" aria-label="Close" onclick={() => (drawer = false)}></button>{/if}
			<aside class:open={drawer}>
				<button type="button" class="all" class:here={!path} onclick={() => go('')}>All disks</button>
				<ul class="tree">
					{#each places.filter((p) => p.online) as p (p.path)}
						<TreeNode path={p.path} label={p.label} current={path} {hidden} load={loadEntries} open={go} />
					{/each}
				</ul>
				<OutsideSwitch openUntil={access.openUntil} via={access.via} />
			</aside>

			<main class="files">
				{#if !path}
					<div class="start">
						{#if error}<p class="msg">{error}</p>{/if}
						<div class="places">{#each places as p (p.path)}{@render placeCard(p)}{/each}</div>
					</div>
				{:else}
					<div class="tools">
						<nav aria-label="Path">
							<button type="button" class="up" onclick={() => go(path === '/' ? '' : parentOf(path))} aria-label="Up one folder" title="Up (Backspace)">↑</button>
							<ol>
								{#each crumbs as c, i (c.path)}
									<li><button type="button" onclick={() => go(c.path)} aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{c.name}</button></li>
								{/each}
							</ol>
							<button type="button" class="ghost" onclick={() => copyPaths([path])}>Copy path</button>
						</nav>
						<form onsubmit={(e) => (e.preventDefault(), searchInside())}>
							<input bind:this={searchBox} bind:value={query} oninput={() => { if (hits) { if (searchInfo.running) stopWork(); hits = null; } }} type="search" placeholder="Filter, or Enter to search inside" aria-label="Filter this folder, or press Enter to search inside it" autocapitalize="off" autocomplete="off" spellcheck="false" />
						</form>
						<div class="acts">
							<button type="button" class="btn" onclick={measure} disabled={!!measuring || !!hits} title="Add up what's in each folder">Measure folders</button>
							<button type="button" class="btn" onclick={() => download([path])} disabled={path === '/'} title="Everything in this folder, as a zip">Download all</button>
							<label class="check"><input type="checkbox" checked={hidden} onchange={(e) => setHidden(e.currentTarget.checked)} /> Hidden</label>
						</div>
					</div>

					{#if measuring || searchInfo.running}
						<div class="job"><span>{measuring || `Searching for "${searchInfo.q}": ${searchInfo.scanned.toLocaleString()} looked at, ${hits?.length ?? 0} found`}</span><button type="button" onclick={stopWork}>Stop</button></div>
					{:else if hits}
						<div class="job"><span>{hits.length ? `${searchInfo.more ? 'First ' : ''}${count(hits.length, 'match', 'matches')} for "${searchInfo.q}"` : `Nothing called "${searchInfo.q}" in here`}</span><button type="button" onclick={clearSearch}>Clear</button></div>
					{:else if total}
						<div class="job"><span>{bytes(total.bytes)} in {count(total.files, 'file')}.{#if total.skipped}&nbsp;{count(total.skipped, 'folder')} couldn't be read, so the real total is higher.{/if}</span></div>
					{/if}

					<div class="heads">
						<input type="checkbox" checked={allPicked} indeterminate={picked.size > 0 && !allPicked} onchange={pickAll} aria-label="Select all" />
						{@render head('name', 'Name')}{@render head('size', 'Size')}{@render head('kind', 'Type')}{@render head('mtime', 'Changed')}
					</div>

					<div class="list" bind:this={scroller} bind:clientHeight={height} onscroll={(e) => (top = e.currentTarget.scrollTop)}>
						{#if error}
							<p class="msg">{error}</p>
						{:else if !rows.length}
							{#if !searchInfo.running && !hits}<p class="msg">{loading ? 'Loading…' : query ? 'Nothing here matches. Press Enter to search the folders inside.' : hiddenCount ? 'Only hidden files here.' : 'This folder is empty.'}</p>{/if}
						{:else}
							<ul style:height="{rows.length * rowH}px" class:dim={loading}>
								{#each shown as r, k (r.path)}
									{@const i = first + k}
									{@const e = r.entry}
									{@const s = sizes.get(r.path)}
									<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
									<li
										class="row"
										class:picked={picked.has(r.path)}
										class:cursor={cursor === i}
										class:open={preview?.path === r.path}
										class:off={!!e.locked}
										style:transform="translateY({i * rowH}px)"
										bind:offsetHeight={null, (h) => h && (rowH = h)}
										oncontextmenu={(ev) => { ev.preventDefault(); cursor = i; menu = { x: Math.min(ev.clientX, innerWidth - 190), y: Math.min(ev.clientY, innerHeight - 190), row: r }; }}
									>
										<label class="pick"><input type="checkbox" checked={picked.has(r.path)} disabled={!!e.locked} onclick={(ev) => { ev.preventDefault(); toggle(i, ev.shiftKey); }} aria-label="Select {e.name}" /></label>
										<button type="button" class="cells" title={e.locked ? `${e.name}: ${LOCKED[e.locked]}` : e.name} onclick={(ev) => clickRow(ev, i)}>
											<FileIcon entry={e} />
											<span class="nm"><span class="n">{e.name}</span>{#if hits}<span class="sub">{parentOf(r.path)}</span>{:else}<span class="sub phone">{[isDir(e) ? s && bytes(s.bytes) : bytes(e.size), when(e.mtime)].filter(Boolean).join(', ')}</span>{/if}</span>
											<span class="size" class:partial={s?.partial}>
												{#if !isDir(e)}{bytes(e.size)}{:else if s}{s.partial ? '…' : ''}{bytes(s.bytes)}{/if}
												{#if (total || measuring) && !hits && !e.locked}<span class="bar"><span style:width="{(sizeOf(r) / biggest) * 100}%"></span></span>{/if}
											</span>
											<span class="kind">{e.locked ? 'Closed' : e.type === 'link' ? 'Link' : isDir(e) ? 'Folder' : extOf(e.name) || 'File'}</span>
											<span class="mtime">{when(e.mtime)}</span>
										</button>
									</li>
								{/each}
							</ul>
						{/if}
					</div>

					<div class="status">
						{#if picked.size}
							<strong>{picked.size.toLocaleString()} selected</strong>
							<button type="button" class="btn main" onclick={() => download([...picked])}>Download</button>
							<button type="button" class="btn" onclick={() => (copying = [...picked])}>Copy to Cosmo</button>
							<button type="button" class="btn opt" onclick={() => copyPaths([...picked])}>Copy paths</button>
							<button type="button" class="btn" onclick={() => picked.clear()}>Clear</button>
						{:else}
							<span>{error || (loading && !rows.length) ? '' : summary}{#if hiddenCount}, {hiddenCount} hidden{/if}{#if truncated}. Only the first {entries.length.toLocaleString()} are shown{/if}</span>
						{/if}
					</div>
				{/if}
			</main>

			{#if preview}
				<div class="pane">
					<FilePreview path={preview.path} entry={preview.entry} onclose={closePreview} oncopy={() => (copying = [preview!.path])} onstep={step} />
				</div>
			{/if}
		</div>
	{/if}

	{#if menu}
		{@const r = menu.row}
		<div class="menu" role="menu" style:left="{menu.x}px" style:top="{menu.y}px">
			<button type="button" role="menuitem" onclick={() => openRow(r)}>{isDir(r.entry) ? 'Open' : 'Preview'}</button>
			{#if hits}<button type="button" role="menuitem" onclick={() => go(parentOf(r.path))}>Open its folder</button>{/if}
			{#if !r.entry.locked && r.entry.type !== 'other'}
				<button type="button" role="menuitem" onclick={() => download([r.path])}>{isDir(r.entry) ? 'Download as zip' : 'Download'}</button>
				<button type="button" role="menuitem" onclick={() => (copying = [r.path])}>Copy to Cosmo</button>
			{/if}
			<button type="button" role="menuitem" onclick={() => copyPaths([r.path])}>Copy path</button>
		</div>
	{/if}
	{#if copying}<CopyDialog paths={copying} onclose={() => (copying = null)} />{/if}
	{#if toast}<div class="toast" role="status">{toast}</div>{/if}
</div>

<style>
	.app { height: 100dvh; display: flex; flex-direction: column; background: var(--mp-bg); color: var(--mp-text-body); font-family: var(--ui-font); overflow: hidden; }
	.app.gate { height: auto; min-height: 100dvh; overflow: visible; }
	button, input { font-family: var(--ui-font); }
	.bar-btn { padding: 0.45rem 0.8rem; border: 0; border-radius: 999px; background: var(--card); color: var(--ink); font: 600 0.76rem var(--ui-font); text-decoration: none; cursor: pointer; }
	.bar-btn:hover { background: var(--t2); }
	.places-btn { display: none; }

	.card { width: min(30rem, calc(100vw - 2rem)); box-sizing: border-box; margin: 12vh auto 0; padding: 1.7rem; background: var(--mp-bg-elevated); border: 1px solid var(--mp-border); border-radius: var(--r-md); font-size: 0.92rem; line-height: 1.5; }
	.card h1 { margin: 0 0 0.5rem; font: 600 1.35rem var(--ui-font); color: var(--mp-text); }
	.card p { margin: 0 0 1.1rem; }
	.card .small { margin: 1.1rem 0 0; font-size: 0.8rem; color: var(--mp-text-muted); }
	.card a:not(.btn) { color: var(--mp-accent); }
	.row-btns { display: flex; flex-wrap: wrap; gap: 0.5rem; }

	.work { flex: 1; min-height: 0; display: grid; grid-template-columns: 250px minmax(0, 1fr); border-top: 1px solid var(--mp-border); }
	.work.has-preview { grid-template-columns: 250px minmax(0, 1fr) minmax(320px, 34%); }
	aside { display: flex; flex-direction: column; gap: 0.5rem; min-height: 0; padding: 0.7rem 0.6rem; background: var(--mp-bg-elevated); border-right: 1px solid var(--mp-border); }
	.all { flex: none; padding: 0.45rem 0.6rem; border: 0; border-radius: 8px; background: none; color: var(--mp-text); font-size: 0.82rem; font-weight: 600; text-align: left; cursor: pointer; }
	.all:hover, .all.here { background: var(--mp-bg-subtle); }
	.tree { flex: 1; min-height: 0; overflow: auto; list-style: none; margin: 0; padding: 0; }
	.pane { min-height: 0; min-width: 0; border-left: 1px solid var(--mp-border); }

	.files { display: flex; flex-direction: column; min-height: 0; min-width: 0; }
	.start { overflow: auto; padding: 1.2rem; }
	.places { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 0.8rem; }
	.place { display: grid; gap: 0.35rem; padding: 1.1rem; border: 1px solid var(--mp-border); border-radius: var(--r-md); background: var(--mp-bg-elevated); color: var(--mp-text-muted); font-size: 0.8rem; text-align: left; cursor: pointer; align-content: start; }
	.place:hover:enabled { border-color: var(--mp-accent-secondary); }
	.place:disabled { opacity: 0.55; cursor: default; }
	.place strong { font-size: 1rem; color: var(--mp-text); }
	.meter { height: 6px; margin-top: 0.4rem; border-radius: 999px; background: var(--mp-bg-subtle); overflow: hidden; }
	.meter span { display: block; height: 100%; background: var(--grad); }

	.tools { display: flex; flex-wrap: wrap; align-items: center; gap: 0.55rem 0.8rem; padding: 0.65rem 0.9rem; }
	nav { flex: 1 1 18rem; display: flex; align-items: center; gap: 0.35rem; min-width: 0; }
	nav ol { display: flex; min-width: 0; margin: 0; padding: 0; list-style: none; overflow-x: auto; scrollbar-width: none; }
	nav li { display: flex; align-items: center; flex: none; }
	nav li + li::before { content: '/'; color: var(--mp-text-faint); }
	nav li button { padding: 0.3rem 0.35rem; border: 0; border-radius: 6px; background: none; color: var(--mp-text-muted); font-size: 0.86rem; cursor: pointer; white-space: nowrap; }
	nav li button:hover { background: var(--mp-bg-subtle); }
	nav li button[aria-current] { color: var(--mp-text); font-weight: 600; }
	.up { flex: none; width: 2rem; height: 2rem; border: 1px solid var(--mp-border-strong); border-radius: 8px; background: none; color: var(--mp-text); cursor: pointer; }
	.ghost { flex: none; border: 0; background: none; color: var(--mp-text-faint); font-size: 0.74rem; cursor: pointer; }
	.ghost:hover { color: var(--mp-accent); }
	form { flex: 0 1 17rem; }
	input[type='search'] { width: 100%; box-sizing: border-box; padding: 0.45rem 0.75rem; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background: var(--mp-bg-elevated); color: var(--mp-text); font-size: 0.82rem; }
	.acts { display: flex; align-items: center; gap: 0.5rem; }
	.btn { padding: 0.45rem 0.8rem; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background: none; color: var(--mp-text); font: 600 0.78rem var(--ui-font); text-decoration: none; cursor: pointer; white-space: nowrap; }
	.btn:hover:enabled { border-color: var(--mp-accent); }
	.btn:disabled { opacity: 0.45; cursor: default; }
	.btn.main { background: var(--mp-btn-bg); border-color: var(--mp-btn-bg); color: var(--mp-btn-fg); }
	.check { display: flex; align-items: center; gap: 0.35rem; font-size: 0.78rem; color: var(--mp-text-muted); cursor: pointer; }
	input[type='checkbox'] { accent-color: var(--mp-accent); width: 1rem; height: 1rem; margin: 0; }

	.job { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin: 0 0.9rem 0.55rem; padding: 0.45rem 0.8rem; border-radius: var(--r-sm); background: var(--mp-bg-subtle); font-size: 0.8rem; }
	.job span { min-width: 0; overflow-wrap: anywhere; }
	.job button { flex: none; border: 0; background: none; color: var(--mp-accent); font-weight: 600; font-size: 0.8rem; cursor: pointer; }

	.heads, .row { box-sizing: border-box; }
	.heads { display: grid; grid-template-columns: 2.6rem minmax(0, 1fr) 9rem 5.5rem 7rem; align-items: center; padding: 0 0.9rem 0 0; border-bottom: 1px solid var(--mp-border); }
	.heads input { justify-self: center; }
	.h { padding: 0.45rem 0; border: 0; background: none; color: var(--mp-text-muted); font-size: 0.74rem; font-weight: 600; text-align: left; cursor: pointer; }
	.h:hover { color: var(--mp-text); }
	.h.size { text-align: right; padding-right: 1.4rem; }
	.list { flex: 1; min-height: 0; overflow: auto; }
	.list ul { position: relative; margin: 0; padding: 0; list-style: none; }
	.list ul.dim { opacity: 0.5; }
	.row { position: absolute; inset: 0 0 auto; height: 38px; display: grid; grid-template-columns: 2.6rem minmax(0, 1fr); align-items: center; border-bottom: 1px solid var(--mp-border-subtle); }
	.row:hover { background: var(--mp-bg-hover); }
	.row.open, .row.picked { background: var(--mp-bg-subtle); }
	.row.cursor { box-shadow: inset 3px 0 0 var(--mp-accent); }
	.row.off .cells { color: var(--mp-text-faint); }
	.pick { display: grid; place-items: center; height: 100%; cursor: pointer; }
	.cells { display: grid; grid-template-columns: auto minmax(0, 1fr) 9rem 5.5rem 7rem; align-items: center; height: 100%; padding: 0 0.9rem 0 0; border: 0; background: none; color: var(--mp-text); font-size: 0.84rem; text-align: left; cursor: pointer; }
	.nm { display: grid; min-width: 0; padding: 0 0.8rem 0 0.6rem; }
	.n, .sub { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.sub { font-size: 0.7rem; color: var(--mp-text-muted); }
	.sub.phone { display: none; }
	.cells .size { text-align: right; padding-right: 1.4rem; font-variant-numeric: tabular-nums; font-size: 0.8rem; color: var(--mp-text-body); }
	.cells .size.partial { color: var(--mp-text-faint); }
	.bar { display: block; height: 3px; margin-top: 3px; border-radius: 9px; background: var(--mp-bg-subtle); overflow: hidden; }
	.bar span { display: block; height: 100%; margin-left: auto; background: var(--mp-accent-secondary); }
	.cells .kind, .cells .mtime { font-size: 0.78rem; color: var(--mp-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.msg { margin: 3rem auto; padding: 0 1rem; max-width: 26rem; text-align: center; font-size: 0.88rem; color: var(--mp-text-muted); }

	.status { display: flex; align-items: center; gap: 0.5rem; min-height: 2.9rem; padding: 0 0.9rem env(safe-area-inset-bottom); border-top: 1px solid var(--mp-border); font-size: 0.78rem; color: var(--mp-text-muted); }
	.status strong { margin-right: auto; color: var(--mp-text); white-space: nowrap; }

	.menu { position: fixed; z-index: 60; min-width: 170px; padding: 0.3rem; border: 1px solid var(--mp-border); border-radius: var(--r-sm); background: var(--mp-bg-elevated); box-shadow: 0 12px 32px rgba(20, 14, 26, 0.2); }
	.menu button { display: block; width: 100%; padding: 0.5rem 0.7rem; border: 0; border-radius: 7px; background: none; color: var(--mp-text); font-size: 0.82rem; text-align: left; cursor: pointer; }
	.menu button:hover { background: var(--mp-bg-subtle); }
	.toast { position: fixed; left: 50%; bottom: 4.5rem; z-index: 70; transform: translateX(-50%); max-width: calc(100vw - 2rem); padding: 0.6rem 1rem; border-radius: var(--r-sm); background: var(--mp-btn-bg); color: var(--mp-btn-fg); font-size: 0.82rem; }
	.shade { display: none; }

	@media (max-width: 1180px) {
		.work.has-preview { grid-template-columns: minmax(0, 1fr) minmax(320px, 45%); }
		.work.has-preview aside { display: none; }
		.has-preview .heads { grid-template-columns: 2.6rem minmax(0, 1fr) 7rem; }
		.has-preview .cells { grid-template-columns: auto minmax(0, 1fr) 7rem; }
		.has-preview .kind, .has-preview .mtime { display: none; }
	}
	@media (max-width: 860px) {
		.places-btn { display: block; }
		.work, .work.has-preview { grid-template-columns: minmax(0, 1fr); }
		aside, .work.has-preview aside { position: fixed; z-index: 50; inset: 0 auto 0 0; width: min(20rem, 85vw); box-sizing: border-box; display: none; padding-bottom: calc(0.7rem + env(safe-area-inset-bottom)); }
		aside.open, .work.has-preview aside.open { display: flex; }
		.shade { display: block; position: fixed; z-index: 49; inset: 0; border: 0; background: rgba(20, 14, 26, 0.4); }
		.pane { position: fixed; z-index: 45; inset: 0; border: 0; }
		.tools { padding: 0.55rem 0.8rem; }
		nav { flex-basis: 100%; }
		form { flex: 1 1 100%; }
		input[type='search'] { font-size: 1rem; }
		.heads, .has-preview .heads { grid-template-columns: 2.9rem auto auto auto; justify-content: start; gap: 0 1.1rem; }
		.h.size { padding: 0.55rem 0; }
		.h.kind { display: none; }
		.row { height: 56px; grid-template-columns: 2.9rem minmax(0, 1fr); }
		.cells, .has-preview .cells { grid-template-columns: auto minmax(0, 1fr); font-size: 0.92rem; }
		.cells .size, .cells .kind, .cells .mtime { display: none; }
		.sub.phone { display: block; }
		.sub { font-size: 0.76rem; }
		.status { flex-wrap: wrap; padding-block: 0.4rem; }
		.status .opt { display: none; }
		.status strong { width: 100%; }
	}
</style>
