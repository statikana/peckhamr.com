<script lang="ts">
	import SiteBar from '../../../../lib/bloom/SiteBar.svelte';
	import MarkdownView from '../../../../lib/cosmo/MarkdownView.svelte';
	import { isMarkdown } from '../../../../lib/cosmo/fileKinds';
	import { onMount } from 'svelte';
	import { page } from '$app/state';

	type Scope = 'none' | 'own' | 'all';
	interface KeyInfo {
		label: string;
		target_type: 'folder' | 'file';
		target_name: string;
		target_ok: boolean;
		permissions: { view: Scope; add: boolean; edit: Scope; delete: Scope; convert?: boolean; tex?: boolean };
		status: 'active' | 'expired' | 'full';
		max_files: number;
		remaining: number | null;
		max_file_bytes: number;
		expires_at: number;
		part_bytes: number;
	}
	interface KeyFile {
		id: string;
		name: string;
		mime_type: string;
		size_bytes: number;
		updated_at: number;
		description: string;
		own: boolean;
		can_edit: boolean;
		can_delete: boolean;
	}

	type ItemState = 'queued' | 'uploading' | 'done' | 'error' | 'cancelled';
	interface Item {
		key: number;
		file: File;
		state: ItemState;
		loaded: number;
		error: string;
		xhr?: XMLHttpRequest;
		uploadId?: string;
		/** Set when this upload replaces an existing file's contents. */
		replaceOf?: string;
	}

	let { data }: { data: { info: KeyInfo | null; files: KeyFile[]; error: string } } = $props();

	const token = $derived(page.params.token || '');
	const API = '/cosmo/api/key';

	// Rendered on the server; refreshed in the browser after each change.
	// svelte-ignore state_referenced_locally
	let loadError = $state(data.error);
	// svelte-ignore state_referenced_locally
	let info = $state<KeyInfo | null>(data.info);
	// svelte-ignore state_referenced_locally
	let files = $state<KeyFile[]>(data.files);
	let items = $state<Item[]>([]);
	let uploader = $state('');
	let dragging = $state(false);
	let running = false;
	let nextKey = 0;
	let input = $state<HTMLInputElement | undefined>();
	let replaceInput = $state<HTMLInputElement | undefined>();
	let replaceTarget: string | null = null;
	let now = $state(Date.now());
	let renaming = $state<string | null>(null);
	let renameValue = $state('');
	let confirmDelete = $state<string | null>(null);
	let busyId = $state<string | null>(null);
	let actionError = $state('');
	let textPreview = $state('');

	const perms = $derived(info?.permissions ?? { view: 'none' as Scope, add: false, edit: 'none' as Scope, delete: 'none' as Scope, convert: false });
	const open = $derived(!!info && info.status !== 'expired' && (info.expires_at === 0 || info.expires_at > now));
	const canAdd = $derived(open && perms.add && info?.target_ok !== false && (info?.remaining == null || info.remaining > 0));
	const isFileKey = $derived(info?.target_type === 'file');
	const single = $derived(isFileKey ? files[0] : undefined);
	/** Add-only links can't list; they show what this browser sent and may still change. */
	const managesOwnOnly = $derived(perms.view === 'none' && (perms.edit !== 'none' || perms.delete !== 'none'));
	const freeSlots = $derived(
		info?.remaining == null ? Infinity : info.remaining - items.filter((i) => i.state === 'queued' && !i.replaceOf).length
	);
	const queueShown = $derived(items.filter((i) => i.state !== 'done'));
	const title = $derived(info?.label || info?.target_name || (perms.add && perms.view === 'none' ? 'Send files' : 'Shared files'));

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
		return `${Math.round(h / 24)} days`;
	}

	function fileUrl(id: string, download = false): string {
		const q = new URLSearchParams({ token, file: id });
		if (download) q.set('download', '1');
		return `${API}?${q}`;
	}

	function isTextLike(mime: string, name: string): boolean {
		return (
			mime.startsWith('text/') ||
			mime === 'application/json' ||
			/\.(md|txt|json|py|ts|js|nix|sh|ya?ml|toml|tex|csv|css|html|svelte|rs|c|cpp|h)$/i.test(name)
		);
	}

	async function api(body: Record<string, unknown>) {
		const res = await fetch(API, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ token, ...body })
		});
		const d = (await res.json().catch(() => ({}))) as Record<string, any>;
		if (!res.ok || !d.ok) throw new Error(d.error || `Request failed (${res.status})`);
		return d;
	}

	// ---- Files this browser sent (only needed when the key can't list) ----
	const storeKey = $derived(`cosmo-key-files:${token}`);

	function readSent(): string[] {
		try {
			const ids = JSON.parse(localStorage.getItem(storeKey) || '[]');
			return Array.isArray(ids) ? [...new Set(ids.filter((x): x is string => typeof x === 'string'))] : [];
		} catch {
			return [];
		}
	}

	function writeSent(ids: string[]) {
		try {
			if (ids.length) localStorage.setItem(storeKey, JSON.stringify(ids));
			else localStorage.removeItem(storeKey);
		} catch {
			// private mode: the list lasts until the page closes
		}
	}

	/** Applies a server reply that carries the key's state and, when it can view, its files. */
	function applyState(d: Record<string, any>) {
		if (d.key) info = d.key;
		if (perms.view !== 'none' && Array.isArray(d.files)) files = d.files;
	}

	async function refresh() {
		try {
			const res = await fetch(`${API}?token=${encodeURIComponent(token)}`, { cache: 'no-store' });
			const d = (await res.json().catch(() => ({}))) as Record<string, any>;
			if (!d.ok) throw new Error(d.error || 'Link unavailable');
			applyState(d);
			if (managesOwnOnly) await loadSent();
		} catch (e) {
			loadError = (e as Error).message;
		}
	}

	async function loadSent() {
		const ids = readSent();
		if (!ids.length) {
			files = [];
			return;
		}
		try {
			const d = await api({ action: 'describe', ids });
			files = d.files;
			const live = new Set(files.map((f) => f.id));
			writeSent(ids.filter((id) => live.has(id)));
		} catch {
			// expired or revoked: show nothing rather than stale controls
			files = [];
		}
	}

	onMount(() => {
		if (managesOwnOnly && open) void loadSent();
		if (single && single.size_bytes <= 250_000 && isTextLike(single.mime_type, single.name)) {
			fetch(fileUrl(single.id))
				.then((r) => (r.ok ? r.text() : ''))
				.then((t) => (textPreview = t))
				.catch(() => {});
		}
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

	// ---- Uploads (new files and replacements) ----
	function addFiles(list: FileList | File[] | null | undefined) {
		if (!list || !info || !canAdd) return;
		for (const file of Array.from(list)) {
			const item: Item = { key: nextKey++, file, state: 'queued', loaded: 0, error: '' };
			if (file.size === 0) Object.assign(item, { state: 'error', error: 'Empty file' });
			else if (file.size > info.max_file_bytes) Object.assign(item, { state: 'error', error: `Over the ${fmtBytes(info.max_file_bytes)} limit` });
			else if (freeSlots <= 0) Object.assign(item, { state: 'error', error: 'No files left on this link' });
			items.push(item);
		}
		if (input) input.value = '';
		void run();
	}

	function pickReplacement(f: KeyFile) {
		replaceTarget = f.id;
		actionError = '';
		replaceInput?.click();
	}

	function onReplacePicked(list: FileList | null) {
		const file = list?.[0];
		const target = replaceTarget;
		replaceTarget = null;
		if (replaceInput) replaceInput.value = '';
		if (!file || !target || !info) return;
		const item: Item = { key: nextKey++, file, state: 'queued', loaded: 0, error: '', replaceOf: target };
		if (file.size === 0) Object.assign(item, { state: 'error', error: 'Empty file' });
		else if (file.size > info.max_file_bytes) Object.assign(item, { state: 'error', error: `Over the ${fmtBytes(info.max_file_bytes)} limit` });
		items.push(item);
		void run();
	}

	function putPart(item: Item, partNumber: number, blob: Blob, base: number): Promise<{ part_number: number; etag: string }> {
		return new Promise((resolve, reject) => {
			const xhr = new XMLHttpRequest();
			item.xhr = xhr;
			const qs = new URLSearchParams({ token, file_id: item.uploadId!, part: String(partNumber) });
			xhr.open('PUT', `${API}?${qs}`);
			xhr.upload.onprogress = (e) => {
				const it = items.find((i) => i.key === item.key);
				if (it) it.loaded = base + e.loaded;
			};
			xhr.onload = () => {
				let d: Record<string, any> = {};
				try {
					d = JSON.parse(xhr.responseText);
				} catch {
					// non-JSON error page
				}
				if (xhr.status >= 200 && xhr.status < 300 && d.ok) resolve({ part_number: d.part_number, etag: d.etag });
				else reject(Object.assign(new Error(d.error || `Upload failed (${xhr.status})`), { fatal: xhr.status >= 400 && xhr.status < 500 }));
			};
			xhr.onerror = () => reject(new Error('Network error'));
			xhr.onabort = () => reject(Object.assign(new Error('Cancelled'), { cancelled: true }));
			xhr.send(blob);
		});
	}

	async function uploadOne(item: Item) {
		const meta = { name: item.file.name, size: item.file.size, mime: item.file.type };
		const started = item.replaceOf
			? await api({ action: 'start', replace_file_id: item.replaceOf, ...meta })
			: await api({ action: 'start', ...meta, uploader });
		item.uploadId = started.file_id;
		// The server reserved a slot; reflect it until the next refresh.
		if (!item.replaceOf && info && info.remaining != null) info.remaining = Math.max(0, info.remaining - 1);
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
		const done = await api({ action: 'complete', file_id: item.uploadId, parts });
		applyState(done);
		if (!item.replaceOf && done.file?.id) writeSent([...readSent(), done.file.id]);
		if (managesOwnOnly) await loadSent();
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
					if (item.uploadId) void api({ action: 'abort', file_id: item.uploadId }).catch(() => {});
					await refresh();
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

	// ---- Rename / delete ----
	async function saveRename(f: KeyFile) {
		const name = renameValue.trim();
		if (!name || name === f.name) {
			renaming = null;
			return;
		}
		busyId = f.id;
		actionError = '';
		try {
			const d = await api({ action: 'rename', file_id: f.id, name });
			f.name = d.file.name;
			renaming = null;
		} catch (e) {
			actionError = (e as Error).message;
		} finally {
			busyId = null;
		}
	}

	async function doDelete(f: KeyFile) {
		busyId = f.id;
		actionError = '';
		try {
			const d = await api({ action: 'delete', file_id: f.id });
			applyState(d);
			files = files.filter((x) => x.id !== f.id);
			writeSent(readSent().filter((id) => id !== f.id));
		} catch (e) {
			actionError = (e as Error).message;
		} finally {
			busyId = null;
			confirmDelete = null;
		}
	}

	const listTitle = $derived(
		perms.view === 'all' ? 'Files' : perms.view === 'own' ? 'Files added with this link' : 'Files you sent from this browser'
	);
	const listNote = $derived(
		perms.view === 'none'
			? 'Only this browser remembers these. Anyone with the link can change files sent with it.'
			: perms.view === 'own'
				? 'Everyone with this link sees the files added with it.'
				: ''
	);
</script>

<svelte:head>
	<title>{title} · cosmo</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="key-page">
	<SiteBar title={perms.add && perms.view === 'none' ? 'Upload' : 'Shared'} accent="via cosmo" />

	<main class="main">
		{#if loadError || !info}
			<div class="card center err">{loadError || 'Link unavailable'}</div>
		{:else}
			<div class="card">
				<h1>{title}</h1>
				<div class="pills">
					{#if !open}
						<span class="pill bad">This link has expired</span>
					{:else if !info.target_ok}
						<span class="pill bad">The {isFileKey ? 'file' : 'folder'} behind this link is gone</span>
					{:else}
						{#if perms.view !== 'none'}<span class="pill">{perms.view === 'all' ? 'View and download' : 'See files added here'}</span>{/if}
						{#if perms.add}
							<span class="pill" class:bad={info.remaining === 0}>
								{info.remaining == null ? 'Add any number of files' : info.remaining === 0 ? 'No files left to add' : `Add ${info.remaining} more file${info.remaining === 1 ? '' : 's'}`}
							</span>
						{/if}
						{#if perms.add || perms.edit !== 'none'}<span class="pill">Up to {fmtBytes(info.max_file_bytes)} each</span>{/if}
						{#if perms.edit !== 'none'}<span class="pill">{perms.edit === 'all' ? 'Replace or rename any file' : 'Replace or rename what you add'}</span>{/if}
						{#if perms.delete !== 'none'}<span class="pill">{perms.delete === 'all' ? 'Delete any file' : 'Delete what you add'}</span>{/if}
						{#if perms.convert}<span class="pill">Studio: convert, transcribe, OCR</span>{/if}
						{#if perms.tex}<span class="pill">TeX to PDF</span>{/if}
						<span class="pill" title={info.expires_at ? new Date(info.expires_at).toLocaleString() : ''}>
							{info.expires_at ? `Open for ${timeLeft(info.expires_at - now)}` : 'No expiry'}
						</span>
					{/if}
				</div>

				{#if open && info.target_ok}
					<!-- A key for one file: preview it -->
					{#if isFileKey && single}
						<div class="single-head">
							<div class="meta">{fmtBytes(single.size_bytes)} · {single.mime_type}</div>
							<a class="btn primary" href={fileUrl(single.id, true)} download={single.name}>Download</a>
						</div>
						<div class="preview">
							{#if single.mime_type.startsWith('image/')}
								<img src={fileUrl(single.id)} alt={single.name} />
							{:else if single.mime_type.startsWith('video/')}
								<!-- svelte-ignore a11y_media_has_caption -->
								<video src={fileUrl(single.id)} controls></video>
							{:else if single.mime_type.startsWith('audio/')}
								<audio src={fileUrl(single.id)} controls></audio>
							{:else if single.mime_type === 'application/pdf'}
								<iframe src={fileUrl(single.id)} title={single.name}></iframe>
							{:else if textPreview && isMarkdown(single.mime_type, single.name)}
								<MarkdownView source={textPreview} />
							{:else if textPreview}
								<pre>{textPreview}</pre>
							{:else}
								<div class="no-prev">No preview for this file type. Use Download.</div>
							{/if}
						</div>
					{/if}

					{#if canAdd}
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
						<input bind:this={input} type="file" hidden multiple={info.remaining !== 1} onchange={(e) => addFiles((e.currentTarget as HTMLInputElement).files)} />
					{/if}

					{#if queueShown.length > 0}
						<ul class="items">
							{#each queueShown as it (it.key)}
								<li class="item {it.state}">
									<div class="item-top">
										<span class="item-name">{it.replaceOf ? `Replacing with ${it.file.name}` : it.file.name}</span>
										<span class="item-meta">
											{#if it.state === 'uploading'}{Math.floor((it.loaded / it.file.size) * 100)}%{:else if it.state === 'queued'}waiting{:else if it.state === 'cancelled'}cancelled{:else}{it.error}{/if}
											· {fmtBytes(it.file.size)}
										</span>
										{#if it.state === 'queued' || it.state === 'uploading'}
											<button type="button" class="x" aria-label="Cancel {it.file.name}" onclick={() => cancel(it)}>✕</button>
										{/if}
									</div>
									{#if it.state === 'uploading'}
										<div class="bar"><span style:width="{(it.loaded / it.file.size) * 100}%"></span></div>
									{/if}
								</li>
							{/each}
						</ul>
					{/if}

					<!-- Folder files (or the files this browser sent, for add-only links) -->
					{#if !isFileKey && (perms.view !== 'none' || (managesOwnOnly && files.length > 0))}
						<section class="files">
							<h2>{listTitle} <span class="count">{files.length}</span></h2>
							{#if listNote}<p class="note">{listNote}</p>{/if}
							{#if actionError}<p class="note err">{actionError}</p>{/if}
							{#if files.length === 0}
								<p class="note">{perms.add ? 'Nothing here yet.' : 'This folder is empty.'}</p>
							{:else}
								<ul class="items">
									{#each files as f (f.id)}
										<li class="item file-row">
											{#if renaming === f.id}
												<form class="rename" onsubmit={(e) => (e.preventDefault(), saveRename(f))}>
													<!-- svelte-ignore a11y_autofocus -->
													<input type="text" bind:value={renameValue} maxlength="180" autofocus aria-label="New name for {f.name}" />
													<button type="submit" class="act primary" disabled={busyId === f.id}>Save</button>
													<button type="button" class="act" onclick={() => (renaming = null)}>Cancel</button>
												</form>
											{:else}
												<div class="item-top">
													{#if perms.view !== 'none'}
														<a class="item-name link" href={fileUrl(f.id)} target="_blank" rel="noopener">{f.name}</a>
													{:else}
														<span class="item-name">{f.name}</span>
													{/if}
													<span class="item-meta">{fmtBytes(f.size_bytes)}</span>
												</div>
												<div class="acts">
													{#if confirmDelete === f.id}
														<span class="ask">Delete this file?</span>
														<button type="button" class="act danger" disabled={busyId === f.id} onclick={() => doDelete(f)}>Delete</button>
														<button type="button" class="act" onclick={() => (confirmDelete = null)}>Keep</button>
													{:else}
														{#if perms.view !== 'none'}<a class="act" href={fileUrl(f.id, true)} download={f.name}>Download</a>{/if}
														{#if f.can_edit}
															<button type="button" class="act" onclick={() => pickReplacement(f)}>Replace</button>
															<button type="button" class="act" onclick={() => ((renaming = f.id), (renameValue = f.name), (confirmDelete = null))}>Rename</button>
														{/if}
														{#if f.can_delete}
															<button type="button" class="act" onclick={() => ((confirmDelete = f.id), (renaming = null))}>Delete</button>
														{/if}
													{/if}
												</div>
											{/if}
										</li>
									{/each}
								</ul>
							{/if}
						</section>
					{/if}

					{#if isFileKey && single && (single.can_edit || single.can_delete)}
						<div class="acts single-acts">
							{#if actionError}<p class="note err">{actionError}</p>{/if}
							{#if renaming === single.id}
								<form class="rename" onsubmit={(e) => (e.preventDefault(), saveRename(single))}>
									<input type="text" bind:value={renameValue} maxlength="180" aria-label="New name" />
									<button type="submit" class="act primary">Save</button>
									<button type="button" class="act" onclick={() => (renaming = null)}>Cancel</button>
								</form>
							{:else if confirmDelete === single.id}
								<span class="ask">Delete this file?</span>
								<button type="button" class="act danger" onclick={() => doDelete(single)}>Delete</button>
								<button type="button" class="act" onclick={() => (confirmDelete = null)}>Keep</button>
							{:else}
								{#if single.can_edit}
									<button type="button" class="act" onclick={() => pickReplacement(single)}>Replace</button>
									<button type="button" class="act" onclick={() => ((renaming = single.id), (renameValue = single.name))}>Rename</button>
								{/if}
								{#if single.can_delete}<button type="button" class="act" onclick={() => (confirmDelete = single.id)}>Delete</button>{/if}
							{/if}
						</div>
					{/if}

					<input bind:this={replaceInput} type="file" hidden onchange={(e) => onReplacePicked((e.currentTarget as HTMLInputElement).files)} />

					{@const apiUrl = `${page.url.origin}${API}?token=${token}`}
					<details class="script">
						<summary>Use from a script or AI agent</summary>
						<p>Everything this link allows, as JSON: <code>GET {apiUrl}</code></p>
						<p>Uploads need a <code>Content-Type</code> header (any real type, or <code>application/octet-stream</code>); requests without one are refused.</p>
						{#if perms.view !== 'none'}
							<p>Download a file: <code>GET {apiUrl}&file=FILE_ID&download=1</code></p>
						{/if}
						{#if perms.add}
							<p>Send a file of up to {Math.min(info.part_bytes, info.max_file_bytes) / 1024 ** 2} MB in one request (raw bytes as the body):</p>
							<pre><code>curl -T photo.jpg -H "Content-Type: application/octet-stream" "{apiUrl}&name=photo.jpg&from=YourName"</code></pre>
						{/if}
						{#if perms.edit !== 'none'}
							<p>Replace a file's contents (same limit):</p>
							<pre><code>curl -T new.jpg -H "Content-Type: application/octet-stream" "{apiUrl}&replace=FILE_ID&name=new.jpg"</code></pre>
						{/if}
						{#if perms.edit !== 'none' || perms.delete !== 'none'}
							<p>
								Rename or delete: POST <code>{`{"action":"rename","token":"${token}","file_id":…,"name":…}`}</code> or
								<code>{`{"action":"delete",…}`}</code> to <code>{page.url.origin}{API}</code>.
							</p>
						{/if}
						{#if perms.convert}
							{@const studio = `${page.url.origin}/studio/api?key=${token}`}
							<p>
								Studio (runs on the owner's PC, up to {fmtBytes(info.max_file_bytes)}): send the file as the body with
								<code>op=convert&format=…</code>, <code>op=transcribe</code> or <code>op=ocr</code>, then poll the
								<code>status_url</code> it returns. Transcripts and OCR text come back as <code>job.text</code>.
								{#if perms.add}Add <code>&save=1</code> to also put the result in this folder.{/if}
							</p>
							<pre><code>curl -T lecture.m4a -H "Content-Type: application/octet-stream" "{studio}&op=transcribe&name=lecture.m4a{perms.add ? '&save=1' : ''}"</code></pre>
							<p>What Studio accepts and whether the PC is on: <code>GET {studio}</code></p>
						{/if}
						{#if perms.tex}
							{@const texApi = `${page.url.origin}/studio/api?key=${token}`}
							<p>
								TeX to PDF: send a <code>.tex</code> file, or a <code>.zip</code> project with <code>main=</code> naming the file to
								compile (<code>engine=</code> pdflatex, xelatex or lualatex). The PDF comes back at <code>job.download_url</code>
								and the compiler log as <code>job.log</code>.{#if perms.add} <code>&save=1</code> also puts the PDF in this folder.{/if}
							</p>
							<pre><code>curl -T paper.zip -H "Content-Type: application/octet-stream" "{texApi}&op=tex&name=paper.zip&main=paper.tex"</code></pre>
						{/if}
						{#if (perms.add || perms.edit !== 'none') && info.max_file_bytes > info.part_bytes}
							<p>
								Bigger files: POST <code>{`{"action":"start","token":"${token}","name":…,"size":…,"mime":…}`}</code> (add
								<code>"replace_file_id"</code> to replace), PUT each {fmtBytes(info.part_bytes)} piece to
								<code>{apiUrl}&file_id=…&part=N</code> (exact length; the last one is shorter), then POST
								<code>{`{"action":"complete","token":…,"file_id":…,"parts":[{"part_number":1,"etag":…}]}`}</code>.
							</p>
						{/if}
					</details>
				{/if}
			</div>
		{/if}
	</main>
</div>

<style>
	.key-page {
		min-height: 100vh;
		color: var(--mp-text);
	}
	.main {
		max-width: 720px;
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
		color: var(--mp-red) !important;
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
	h2 {
		margin: 0 0 0.25rem;
		font: 600 0.95rem var(--ui-font);
	}
	.count {
		color: var(--mp-text-muted);
		font-weight: 400;
	}
	.pills {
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
	.single-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		flex-wrap: wrap;
		margin-bottom: 0.8rem;
	}
	.meta {
		font: 400 0.78rem var(--ui-font);
		color: var(--mp-text-muted);
		word-break: break-all;
	}
	.btn {
		padding: 0.55rem 1rem;
		border-radius: var(--r-sm);
		font: 600 0.82rem var(--ui-font);
		text-decoration: none;
	}
	.btn.primary {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
	}
	.preview {
		display: flex;
		justify-content: center;
		margin-bottom: 1rem;
	}
	.preview img,
	.preview video {
		max-width: 100%;
		max-height: 70vh;
		border-radius: var(--r-sm);
	}
	.preview audio {
		width: 100%;
	}
	.preview iframe {
		width: 100%;
		height: 70vh;
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		background: #fff;
	}
	.preview pre {
		width: 100%;
		max-height: 60vh;
		overflow: auto;
		margin: 0;
		padding: 1rem;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		font: 0.82rem/1.5 var(--mono-font);
		white-space: pre-wrap;
		word-break: break-word;
	}
	.no-prev {
		padding: 2rem;
		color: var(--mp-text-muted);
		font-size: 0.86rem;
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
	.name-field input,
	.rename input {
		padding: 0.55rem 0.7rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font: 400 0.92rem var(--ui-font);
		min-width: 0;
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
	.files {
		margin-top: 1.3rem;
	}
	.note {
		margin: 0 0 0.5rem;
		font: 400 0.78rem/1.4 var(--ui-font);
		color: var(--mp-text-muted);
	}
	.items {
		list-style: none;
		margin: 0.8rem 0 0;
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
		font: 500 0.86rem var(--ui-font);
		color: var(--mp-text);
	}
	.item-name.link {
		text-decoration: none;
	}
	.item-name.link:hover {
		text-decoration: underline;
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
	.acts {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem;
		margin-top: 0.45rem;
	}
	.acts:empty {
		display: none;
	}
	.single-acts {
		margin-bottom: 0.5rem;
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
		text-decoration: none;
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
		width: 100%;
	}
	.rename input {
		flex: 1;
		padding: 0.35rem 0.5rem;
	}
	.script {
		margin-top: 1.2rem;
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
		white-space: pre-wrap;
		word-break: break-all;
	}
</style>
