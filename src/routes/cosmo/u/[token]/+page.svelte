<script lang="ts">
	import SiteBar from '../../../../lib/bloom/SiteBar.svelte';
	import { onMount } from 'svelte';
	import { page } from '$app/state';

	interface LinkInfo {
		label: string;
		status: 'active' | 'expired' | 'full';
		max_files: number;
		remaining: number | null;
		max_file_bytes: number;
		expires_at: number;
		part_bytes: number;
	}

	type ItemState = 'queued' | 'uploading' | 'done' | 'error' | 'cancelled';
	interface Item {
		key: number;
		file: File;
		state: ItemState;
		loaded: number;
		error: string;
		xhr?: XMLHttpRequest;
		fileId?: string;
		/** Set when this upload replaces the contents of a file sent earlier. */
		replaceOf?: string;
	}

	/** A file this browser sent through the link, with the key that lets it change the file. */
	interface Mine {
		file_id: string;
		edit_key: string;
		status: 'editable' | 'locked' | 'removed' | 'checking';
		name: string;
		size_bytes?: number;
	}

	let { data }: { data: { link: LinkInfo | null; error: string } } = $props();

	const token = $derived(page.params.token || '');
	const API = '/cosmo/api/drop';

	// Rendered on the server; refreshed in the browser after each upload.
	// svelte-ignore state_referenced_locally
	let loadError = $state(data.error);
	// svelte-ignore state_referenced_locally
	let link = $state<LinkInfo | null>(data.link);
	let items = $state<Item[]>([]);
	let uploader = $state('');
	let dragging = $state(false);
	let running = false;
	let nextKey = 0;
	let input = $state<HTMLInputElement | undefined>();
	let now = $state(Date.now());
	let mine = $state<Mine[]>([]);
	let renaming = $state<string | null>(null);
	let renameValue = $state('');
	let confirmDelete = $state<string | null>(null);
	let busyId = $state<string | null>(null);
	let replaceInput = $state<HTMLInputElement | undefined>();
	let replaceTarget: string | null = null;

	const doneCount = $derived(items.filter((i) => i.state === 'done').length);
	const active = $derived(link?.status === 'active');
	/** Slots not yet claimed by a file waiting in this page's queue. */
	const freeSlots = $derived(
		link?.remaining == null
			? Infinity
			: link.remaining - items.filter((i) => i.state === 'queued' && !i.replaceOf).length
	);
	/** Finished uploads move to "Your files", so the queue only shows what's still going. */
	const queueShown = $derived(items.filter((i) => i.state !== 'done'));

	function fmtBytes(b: number): string {
		if (b < 1024) return `${b} B`;
		if (b < 1024 ** 2) return `${(b / 1024).toFixed(0)} KB`;
		if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(b < 10 * 1024 ** 2 ? 1 : 0)} MB`;
		return `${(b / 1024 ** 3).toFixed(1)} GB`;
	}

	function timeLeft(ms: number): string {
		const min = Math.round(ms / 60000);
		if (min < 1) return 'less than a minute';
		if (min < 60) return `${min} min`;
		const h = Math.round(min / 60);
		if (h < 48) return `${h} hour${h === 1 ? '' : 's'}`;
		const d = Math.round(h / 24);
		return `${d} days`;
	}

	async function api(body: Record<string, unknown>) {
		const res = await fetch(API, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ token, ...body })
		});
		const data = (await res.json().catch(() => ({}))) as Record<string, any>;
		if (!res.ok || !data.ok) throw new Error(data.error || `Upload failed (${res.status})`);
		return data;
	}

	async function refresh() {
		const res = await fetch(`${API}?token=${encodeURIComponent(token)}`, { cache: 'no-store' });
		const data = (await res.json().catch(() => ({}))) as { ok?: boolean; link?: LinkInfo; error?: string };
		if (!data.ok || !data.link) throw new Error(data.error || 'Upload link unavailable');
		link = data.link;
	}

	// ---- Edit keys: kept in this browser only, per link ----
	const storeKey = $derived(`cosmo-upload-edits:${token}`);

	function readStored(): Array<{ file_id: string; edit_key: string; name: string }> {
		try {
			const v = JSON.parse(localStorage.getItem(storeKey) || '[]');
			return Array.isArray(v) ? v.filter((x) => x && typeof x.file_id === 'string' && typeof x.edit_key === 'string') : [];
		} catch {
			return [];
		}
	}

	function writeStored(list: Array<{ file_id: string; edit_key: string; name: string }>) {
		try {
			if (list.length) localStorage.setItem(storeKey, JSON.stringify(list));
			else localStorage.removeItem(storeKey);
		} catch {
			// private mode: edits work until the page closes
		}
	}

	function remember(file_id: string, edit_key: string, name: string) {
		writeStored([...readStored().filter((x) => x.file_id !== file_id), { file_id, edit_key, name }]);
		if (!mine.some((m) => m.file_id === file_id)) mine.push({ file_id, edit_key, name, status: 'checking' });
	}

	async function loadMine() {
		const stored = readStored();
		if (!stored.length) {
			mine = mine.filter((m) => m.status !== 'checking');
			return;
		}
		try {
			const res = await api({ action: 'my_files', files: stored });
			const byId = new Map((res.files as Array<Record<string, any>>).map((f) => [f.file_id, f]));
			const keep = stored.filter((x) => byId.get(x.file_id)?.status !== 'gone');
			if (keep.length !== stored.length) writeStored(keep);
			mine = keep.map((x) => {
				const f = byId.get(x.file_id) || {};
				return { file_id: x.file_id, edit_key: x.edit_key, status: f.status || 'locked', name: f.name || x.name, size_bytes: f.size_bytes };
			});
		} catch {
			// link revoked or offline: show nothing rather than stale controls
		}
	}

	function keyFor(fileId: string): string {
		return mine.find((m) => m.file_id === fileId)?.edit_key || readStored().find((x) => x.file_id === fileId)?.edit_key || '';
	}

	async function saveRename(m: Mine) {
		const name = renameValue.trim();
		if (!name || name === m.name) {
			renaming = null;
			return;
		}
		busyId = m.file_id;
		try {
			const res = await api({ action: 'rename', file_id: m.file_id, edit_key: m.edit_key, name });
			m.name = res.file.name;
			writeStored(readStored().map((x) => (x.file_id === m.file_id ? { ...x, name: m.name } : x)));
			renaming = null;
		} catch (e) {
			editError = (e as Error).message;
		} finally {
			busyId = null;
		}
	}

	async function doDelete(m: Mine) {
		busyId = m.file_id;
		try {
			const res = await api({ action: 'delete', file_id: m.file_id, edit_key: m.edit_key });
			link = res.link;
			writeStored(readStored().filter((x) => x.file_id !== m.file_id));
			mine = mine.filter((x) => x.file_id !== m.file_id);
		} catch (e) {
			editError = (e as Error).message;
		} finally {
			busyId = null;
			confirmDelete = null;
		}
	}

	function pickReplacement(m: Mine) {
		replaceTarget = m.file_id;
		editError = '';
		replaceInput?.click();
	}

	function onReplacePicked(files: FileList | null) {
		const file = files?.[0];
		const target = replaceTarget;
		replaceTarget = null;
		if (replaceInput) replaceInput.value = '';
		if (!file || !target || !link) return;
		const item: Item = { key: nextKey++, file, state: 'queued', loaded: 0, error: '', replaceOf: target };
		if (file.size === 0) Object.assign(item, { state: 'error', error: 'Empty file' });
		else if (file.size > link.max_file_bytes) Object.assign(item, { state: 'error', error: `Over the ${fmtBytes(link.max_file_bytes)} limit` });
		items.push(item);
		void run();
	}

	let editError = $state('');
	const canEdit = $derived(link != null && link.expires_at > now);

	onMount(() => {
		void loadMine();
		const t = setInterval(() => (now = Date.now()), 30_000);
		const stop = (e: Event) => e.preventDefault();
		window.addEventListener('dragover', stop);
		window.addEventListener('drop', stop);
		return () => {
			clearInterval(t);
			window.removeEventListener('dragover', stop);
			window.removeEventListener('drop', stop);
		};
	});

	function addFiles(list: FileList | File[] | null | undefined) {
		if (!list || !link || !active) return;
		for (const file of Array.from(list)) {
			const item: Item = { key: nextKey++, file, state: 'queued', loaded: 0, error: '' };
			if (file.size === 0) Object.assign(item, { state: 'error', error: 'Empty file' });
			else if (file.size > link.max_file_bytes)
				Object.assign(item, { state: 'error', error: `Over the ${fmtBytes(link.max_file_bytes)} limit` });
			else if (freeSlots <= 0) Object.assign(item, { state: 'error', error: 'No files left on this link' });
			items.push(item);
		}
		if (input) input.value = '';
		void run();
	}

	function putPart(item: Item, partNumber: number, blob: Blob, base: number): Promise<{ part_number: number; etag: string }> {
		return new Promise((resolve, reject) => {
			const xhr = new XMLHttpRequest();
			item.xhr = xhr;
			const qs = new URLSearchParams({ token, file_id: item.fileId!, part: String(partNumber) });
			xhr.open('PUT', `${API}?${qs}`);
			xhr.upload.onprogress = (e) => {
				const it = items.find((i) => i.key === item.key);
				if (it) it.loaded = base + e.loaded;
			};
			xhr.onload = () => {
				let data: Record<string, any> = {};
				try {
					data = JSON.parse(xhr.responseText);
				} catch {
					// non-JSON error page
				}
				if (xhr.status >= 200 && xhr.status < 300 && data.ok) resolve({ part_number: data.part_number, etag: data.etag });
				else reject(Object.assign(new Error(data.error || `Upload failed (${xhr.status})`), { fatal: xhr.status >= 400 && xhr.status < 500 }));
			};
			xhr.onerror = () => reject(new Error('Network error'));
			xhr.onabort = () => reject(Object.assign(new Error('Cancelled'), { cancelled: true }));
			xhr.send(blob);
		});
	}

	async function uploadOne(item: Item) {
		const fileInfo = { name: item.file.name, size: item.file.size, mime: item.file.type };
		const started = item.replaceOf
			? await api({ action: 'start', replace_file_id: item.replaceOf, edit_key: keyFor(item.replaceOf), ...fileInfo })
			: await api({ action: 'start', ...fileInfo, uploader });
		item.fileId = started.file_id;
		// The server reserved a slot; reflect it until the next refresh.
		if (!item.replaceOf && link && link.remaining != null) link.remaining = Math.max(0, link.remaining - 1);
		const partBytes = Number(started.part_bytes);
		const parts: Array<{ part_number: number; etag: string }> = [];
		for (let n = 1; n <= started.parts; n++) {
			const start = (n - 1) * partBytes;
			const blob = item.file.slice(start, Math.min(item.file.size, start + partBytes));
			// Retry each part a few times for flaky phone connections.
			for (let attempt = 1; ; attempt++) {
				try {
					parts.push(await putPart(item, n, blob, start));
					break;
				} catch (e) {
					const err = e as Error & { fatal?: boolean; cancelled?: boolean };
					if (err.cancelled || err.fatal || attempt >= 3) throw err;
					await new Promise((r) => setTimeout(r, 1500 * attempt));
				}
			}
		}
		const done = await api({ action: 'complete', file_id: item.fileId, parts });
		link = done.link;
		if (!item.replaceOf && done.file?.edit_key) remember(done.file.id, done.file.edit_key, done.file.name);
		await loadMine();
	}

	async function run() {
		if (running) return;
		running = true;
		try {
			for (;;) {
				const item = items.find((i) => i.state === 'queued');
				if (!item) break;
				item.state = 'uploading';
				try {
					await uploadOne(item);
					item.state = 'done';
					item.loaded = item.file.size;
				} catch (e) {
					const err = e as Error & { cancelled?: boolean };
					item.state = err.cancelled ? 'cancelled' : 'error';
					item.error = err.cancelled ? '' : err.message;
					if (item.fileId) void api({ action: 'abort', file_id: item.fileId }).catch(() => {});
					await refresh().catch(() => {});
				} finally {
					item.xhr = undefined;
				}
			}
		} finally {
			running = false;
		}
	}

	function cancel(item: Item) {
		if (item.state === 'queued') item.state = 'cancelled';
		else if (item.state === 'uploading') item.xhr?.abort();
	}

	function onDrop(e: DragEvent) {
		e.preventDefault();
		dragging = false;
		addFiles(e.dataTransfer?.files);
	}
</script>

<svelte:head>
	<title>{link?.label || 'Upload'} · cosmo</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="drop-page">
	<SiteBar title="Upload" accent="via cosmo" />

	<main class="main">
		{#if loadError || !link}
			<div class="card center err">{loadError || 'Upload link unavailable'}</div>
		{:else}
			<div class="card">
				<h1>{link.label || 'Send files'}</h1>
				<div class="limits">
					{#if link.status === 'expired'}
						<span class="pill bad">This link has expired</span>
					{:else if link.status === 'full'}
						<span class="pill bad">No files left on this link</span>
					{:else}
						<span class="pill">
							{link.remaining == null ? 'Any number of files' : `${link.remaining} file${link.remaining === 1 ? '' : 's'} left`}
						</span>
						<span class="pill">Up to {fmtBytes(link.max_file_bytes)} each</span>
						<span class="pill" title={new Date(link.expires_at).toLocaleString()}>
							Open for {timeLeft(link.expires_at - now)}
						</span>
					{/if}
				</div>

				{#if active}
					<label class="name-field">
						<span>Your name <em>(optional, so they know who sent it)</em></span>
						<input type="text" bind:value={uploader} maxlength="80" autocomplete="name" placeholder="e.g. Sam" />
					</label>

					<button
						type="button"
						class="zone"
						class:dragging
						ondragenter={(e) => (e.preventDefault(), (dragging = true))}
						ondragover={(e) => e.preventDefault()}
						ondragleave={(e) => e.currentTarget === e.target && (dragging = false)}
						ondrop={onDrop}
						onclick={() => input?.click()}
					>
						<svg viewBox="0 0 24 24" aria-hidden="true">
							<path d="M12 16V4M7 9l5-5 5 5M5 20h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
						</svg>
						<strong>Choose files</strong>
						<span>or drop them here</span>
					</button>
					<input
						bind:this={input}
						type="file"
						hidden
						multiple={link.remaining !== 1}
						onchange={(e) => addFiles((e.currentTarget as HTMLInputElement).files)}
					/>
				{/if}

				{#if queueShown.length > 0}
					<ul class="items">
						{#each queueShown as it (it.key)}
							<li class="item {it.state}">
								<div class="item-top">
									<span class="item-name">{it.replaceOf ? `Replacing with ${it.file.name}` : it.file.name}</span>
									<span class="item-meta">
										{#if it.state === 'uploading'}
											{Math.floor((it.loaded / it.file.size) * 100)}%
										{:else if it.state === 'done'}
											✓ sent
										{:else if it.state === 'queued'}
											waiting
										{:else if it.state === 'cancelled'}
											cancelled
										{:else}
											{it.error}
										{/if}
										· {fmtBytes(it.file.size)}
									</span>
									{#if it.state === 'queued' || it.state === 'uploading'}
										<button type="button" class="x" aria-label="Cancel {it.file.name}" onclick={() => cancel(it)}>✕</button>
									{/if}
								</div>
								{#if it.state === 'uploading' || it.state === 'done'}
									<div class="bar"><span style:width="{(it.loaded / it.file.size) * 100}%"></span></div>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
				{#if doneCount > 0}
					<p class="sent-note">{doneCount} upload{doneCount === 1 ? '' : 's'} finished.</p>
				{/if}

				{#if mine.length > 0}
					<section class="mine">
						<h2>Your files</h2>
						<p class="mine-note">
							{#if canEdit}
								You can replace, rename or delete these until the link closes. Only this browser can.
							{:else}
								This link has closed, so these can’t be changed anymore.
							{/if}
						</p>
						{#if editError}<p class="mine-err">{editError}</p>{/if}
						<ul class="items">
							{#each mine as m (m.file_id)}
								<li class="item mine-row" class:dim={m.status !== 'editable'}>
									{#if renaming === m.file_id}
										<form class="rename" onsubmit={(e) => (e.preventDefault(), saveRename(m))}>
											<!-- svelte-ignore a11y_autofocus -->
											<input type="text" bind:value={renameValue} maxlength="180" autofocus aria-label="New name for {m.name}" />
											<button type="submit" class="act primary" disabled={busyId === m.file_id}>Save</button>
											<button type="button" class="act" onclick={() => (renaming = null)}>Cancel</button>
										</form>
									{:else}
										<div class="item-top">
											<span class="item-name">{m.name}</span>
											<span class="item-meta">
												{#if m.status === 'removed'}removed by the owner{:else if m.size_bytes != null}{fmtBytes(m.size_bytes)}{/if}
											</span>
										</div>
										{#if m.status === 'editable' && canEdit}
											<div class="acts">
												{#if confirmDelete === m.file_id}
													<span class="ask">Delete this file?</span>
													<button type="button" class="act danger" disabled={busyId === m.file_id} onclick={() => doDelete(m)}>Delete</button>
													<button type="button" class="act" onclick={() => (confirmDelete = null)}>Keep</button>
												{:else}
													<button type="button" class="act" onclick={() => pickReplacement(m)}>Replace</button>
													<button type="button" class="act" onclick={() => ((renaming = m.file_id), (renameValue = m.name), (confirmDelete = null))}>Rename</button>
													<button type="button" class="act" onclick={() => ((confirmDelete = m.file_id), (renaming = null))}>Delete</button>
												{/if}
											</div>
										{/if}
									{/if}
								</li>
							{/each}
						</ul>
						<input bind:this={replaceInput} type="file" hidden onchange={(e) => onReplacePicked((e.currentTarget as HTMLInputElement).files)} />
					</section>
				{/if}

				{#if active}
					{@const apiUrl = `${page.url.origin}${API}?token=${token}`}
					{@const oneShotMb = Math.min(link.part_bytes, link.max_file_bytes) / 1024 ** 2}
					<details class="script">
						<summary>Upload from a script or AI agent</summary>
						<p>Send a file of up to {oneShotMb} MB in one request (raw bytes as the body):</p>
						<pre><code>curl -T photo.jpg "{apiUrl}&name=photo.jpg&from=YourName"</code></pre>
						<p>
							<code>name</code> is the filename to save, <code>from</code> (optional) says who sent it. The reply is JSON
							with <code>ok</code>, the saved file and how many files are left.
						</p>
						{#if link.max_file_bytes > link.part_bytes}
							<p>
								Bigger files, up to {fmtBytes(link.max_file_bytes)}: POST
								<code>{`{"action":"start","token":"${token}","name":…,"size":…,"mime":…}`}</code> to
								<code>{page.url.origin}{API}</code>, PUT each {fmtBytes(link.part_bytes)} piece to
								<code>{apiUrl}&file_id=…&part=N</code> (exact length; the last one is shorter), then POST
								<code>{`{"action":"complete","token":…,"file_id":…,"parts":[{"part_number":1,"etag":…}]}`}</code>
								with the etags the PUTs returned.
							</p>
						{/if}
						<p>
							Every finished upload returns <code>file.id</code> and <code>file.edit_key</code>. Keep them to change that
							file until the link closes (same {fmtBytes(link.max_file_bytes)} limit):
						</p>
						<pre><code>curl -T new.jpg -H "X-Edit-Key: EDIT_KEY" "{apiUrl}&replace=FILE_ID&name=new.jpg"</code></pre>
						<p>
							Rename or delete: POST <code>{`{"action":"rename","token":"${token}","file_id":…,"edit_key":…,"name":…}`}</code> or
							<code>{`{"action":"delete",…}`}</code> to <code>{page.url.origin}{API}</code>. Bigger replacements use the
							start/part/complete flow with <code>"replace_file_id"</code> and <code>"edit_key"</code> added to start.
						</p>
						<p>Link status as JSON: <code>GET {apiUrl}</code></p>
					</details>
				{/if}
			</div>
		{/if}
	</main>
</div>

<style>
	.drop-page {
		min-height: 100vh;
		color: var(--mp-text);
	}
	.main {
		max-width: 640px;
		margin: 1.8rem auto;
		padding: 0 1rem;
	}
	.card {
		background: var(--card);
		border-radius: 28px;
		padding: clamp(1.25rem, 4vw, 2rem);
	}
	.center {
		text-align: center;
		padding: 2.5rem;
		color: var(--mp-text-muted);
	}
	.err {
		color: var(--mp-red);
	}
	h1 {
		margin: 0 0 0.6rem;
		font-family: var(--serif);
		font-weight: 400;
		font-size: clamp(1.8rem, 5vw, 2.4rem);
		line-height: 1.05;
		letter-spacing: -0.01em;
		word-break: break-word;
	}
	.limits {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
		margin-bottom: 1.1rem;
	}
	.pill {
		padding: 0.2rem 0.6rem;
		border-radius: 999px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
		font: 500 0.74rem/1.4 var(--ui-font);
		color: var(--mp-text-muted);
	}
	.pill.bad {
		color: var(--mp-red);
		border-color: currentColor;
	}
	.name-field {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		margin-bottom: 0.9rem;
		font: 500 0.78rem/1.3 var(--ui-font);
	}
	.name-field em {
		font-style: normal;
		color: var(--mp-text-muted);
		font-weight: 400;
	}
	.name-field input {
		padding: 0.55rem 0.7rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font: 400 0.95rem var(--ui-font);
	}
	.zone {
		width: 100%;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.25rem;
		padding: 2rem 1rem;
		border: 1.5px dashed var(--mp-border-strong);
		border-radius: 18px;
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		cursor: pointer;
		transition: border-color 0.15s, background 0.15s;
	}
	.zone:hover,
	.zone.dragging {
		border-color: var(--mp-accent);
	}
	.zone.dragging {
		background: color-mix(in srgb, var(--mp-accent) 8%, var(--mp-bg));
	}
	.zone svg {
		width: 28px;
		height: 28px;
		color: var(--mp-accent);
	}
	.zone strong {
		font-size: 0.95rem;
	}
	.zone span {
		font-size: 0.78rem;
		color: var(--mp-text-muted);
	}
	.items {
		list-style: none;
		margin: 1rem 0 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	.item {
		padding: 0.55rem 0.7rem;
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		background: var(--mp-bg);
	}
	.item-top {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-width: 0;
	}
	.item-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font: 500 0.85rem var(--ui-font);
	}
	.item-meta {
		flex-shrink: 0;
		font: 400 0.72rem var(--ui-font);
		color: var(--mp-text-muted);
	}
	.item.error .item-meta {
		color: var(--mp-red);
		flex-shrink: 1;
		text-align: right;
	}
	.item.done .item-meta {
		color: var(--mp-green, #2a8a4a);
	}
	.x {
		flex-shrink: 0;
		width: 1.5rem;
		height: 1.5rem;
		padding: 0;
		border: none;
		border-radius: 6px;
		background: transparent;
		color: var(--mp-text-muted);
		cursor: pointer;
	}
	.x:hover {
		background: var(--mp-border);
	}
	.bar {
		height: 4px;
		margin-top: 0.45rem;
		border-radius: 999px;
		background: var(--mp-border);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		background: var(--mp-accent);
		transition: width 0.2s;
	}
	.item.done .bar span {
		background: var(--mp-green, #2a8a4a);
	}
	.script {
		margin-top: 1.1rem;
		font: 400 0.8rem/1.5 var(--ui-font);
		color: var(--mp-text-muted);
	}
	.script summary {
		cursor: pointer;
		color: var(--mp-text);
	}
	.script p {
		margin: 0.5rem 0;
	}
	.script code {
		font-family: var(--mono-font);
		font-size: 0.74rem;
		word-break: break-all;
	}
	.script pre {
		margin: 0.4rem 0;
		padding: 0.6rem 0.7rem;
		border-radius: var(--r-sm);
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		overflow-x: auto;
		white-space: pre-wrap;
		word-break: break-all;
	}
	.mine {
		margin-top: 1.4rem;
	}
	.mine h2 {
		margin: 0 0 0.2rem;
		font: 600 0.95rem var(--ui-font);
	}
	.mine-note,
	.mine-err {
		margin: 0 0 0.4rem;
		font: 400 0.78rem/1.4 var(--ui-font);
		color: var(--mp-text-muted);
	}
	.mine-err {
		color: var(--mp-red);
	}
	.mine-row.dim .item-name {
		color: var(--mp-text-muted);
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem;
		margin-top: 0.45rem;
	}
	.ask {
		font: 500 0.78rem var(--ui-font);
		margin-right: 0.2rem;
	}
	.act {
		padding: 0.3rem 0.65rem;
		border-radius: 8px;
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-elevated, var(--mp-bg));
		color: var(--mp-text);
		font: 500 0.76rem var(--ui-font);
		cursor: pointer;
	}
	.act:hover:not(:disabled) {
		border-color: var(--mp-accent);
	}
	.act.primary {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		border-color: var(--mp-btn-bg);
	}
	.act.danger {
		color: var(--mp-red);
		border-color: currentColor;
	}
	.act:disabled {
		opacity: 0.6;
		cursor: default;
	}
	.rename {
		display: flex;
		gap: 0.35rem;
		min-width: 0;
	}
	.rename input {
		flex: 1;
		min-width: 0;
		padding: 0.35rem 0.5rem;
		border-radius: 8px;
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font: 400 0.85rem var(--ui-font);
	}
	.sent-note {
		margin: 0.8rem 0 0;
		font: 400 0.8rem var(--ui-font);
		color: var(--mp-text-muted);
	}
</style>
