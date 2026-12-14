<script lang="ts">
	import QRCode from 'qrcode';

	interface FolderRef {
		id: string;
		parent_id: string;
		name: string;
	}

	interface Props {
		folders: FolderRef[];
		/** Folder picked when the dialog opens ('' = My Drive). */
		folderId?: string;
		onClose: () => void;
		/** Called after a link is created, so the caller can refresh its list. */
		onCreated?: () => void;
		toast: (msg: string, kind?: 'ok' | 'err' | 'info') => void;
	}

	let { folders, folderId = '', onClose, onCreated, toast }: Props = $props();

	const FILE_COUNTS = [1, 2, 5, 10, 25, 100, 0] as const; // 0 = unlimited
	const WINDOWS = [
		{ h: 1, label: '1 hour' },
		{ h: 6, label: '6 hours' },
		{ h: 24, label: '1 day' },
		{ h: 72, label: '3 days' },
		{ h: 168, label: '1 week' },
		{ h: 720, label: '30 days' }
	] as const;
	const SIZES_MB = [10, 20, 50, 100, 250, 500, 1024, 2048] as const;

	// svelte-ignore state_referenced_locally
	let folder = $state(folderId);
	let label = $state('');
	let maxFiles = $state<number>(5);
	let windowHours = $state<number>(24);
	let maxMb = $state<number>(100);
	let busy = $state(false);
	let error = $state('');
	let url = $state('');
	let expiresAt = $state(0);
	let qr = $state('');

	$effect(() => {
		const target = url;
		qr = '';
		if (!target) return;
		QRCode.toDataURL(target, { margin: 1, width: 360, errorCorrectionLevel: 'M' })
			.then((d) => {
				if (url === target) qr = d;
			})
			.catch(() => {});
	});

	/** "Parent / Child" names so nested folders are told apart. */
	function folderPath(id: string): string {
		const byId = new Map(folders.map((f) => [f.id, f]));
		const parts: string[] = [];
		const seen = new Set<string>();
		let cur = byId.get(id);
		while (cur && !seen.has(cur.id) && parts.length < 8) {
			seen.add(cur.id);
			parts.unshift(cur.name);
			cur = byId.get(cur.parent_id);
		}
		return parts.join(' / ');
	}

	const folderOptions = $derived(
		folders.map((f) => ({ id: f.id, path: folderPath(f.id) })).sort((a, b) => a.path.localeCompare(b.path))
	);

	function sizeLabel(mb: number): string {
		return mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`;
	}

	async function create() {
		busy = true;
		error = '';
		try {
			const res = await fetch('/cosmo/api', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'create_upload_link',
					folder_id: folder,
					label,
					max_files: maxFiles,
					window_hours: windowHours,
					max_file_mb: maxMb
				})
			});
			const data = (await res.json().catch(() => ({}))) as { ok?: boolean; token?: string; expires_at?: number; error?: string };
			if (!res.ok || !data.ok || !data.token) throw new Error(data.error || `HTTP ${res.status}`);
			url = `${window.location.origin}/cosmo/u/${data.token}`;
			expiresAt = data.expires_at || 0;
			onCreated?.();
			try {
				await navigator.clipboard.writeText(url);
				toast('Upload link copied', 'ok');
			} catch {
				toast('Upload link created', 'ok');
			}
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(url);
			toast('Copied', 'ok');
		} catch {
			toast('Couldn’t copy; select the link and copy it', 'err');
		}
	}
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onClose()} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="ul-bg" onclick={onClose}>
	<div class="ul-dialog" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="ul-title" tabindex="-1">
		<div class="ul-head">
			<h3 id="ul-title">Upload link</h3>
			<p>Anyone with the link can add files without signing in. They can't see what's already in the folder.</p>
		</div>

		{#if url}
			<div class="ul-done">
				<code>{url}</code>
				<button type="button" class="ul-btn primary" onclick={copy}>Copy</button>
			</div>
			{#if qr}
				<figure class="ul-qr">
					<img src={qr} alt="QR code for the upload link" width="180" height="180" />
					<figcaption>Scan to open the link on another phone</figcaption>
				</figure>
			{/if}
			<p class="ul-note">
				{maxFiles ? `${maxFiles} file${maxFiles === 1 ? '' : 's'}` : 'Any number of files'}, up to {sizeLabel(maxMb)} each, into
				{folder ? folderPath(folder) : 'My Drive'}. Closes {new Date(expiresAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.
				Manage it under Shared.
			</p>
			<div class="ul-foot">
				<button type="button" class="ul-btn" onclick={() => (url = '')}>Make another</button>
				<button type="button" class="ul-btn primary" onclick={onClose}>Done</button>
			</div>
		{:else}
			<label class="ul-field">
				<span>Into folder</span>
				<select bind:value={folder}>
					<option value="">My Drive</option>
					{#each folderOptions as f (f.id)}
						<option value={f.id}>{f.path}</option>
					{/each}
				</select>
			</label>

			<label class="ul-field">
				<span>Title shown to uploaders <em>(optional)</em></span>
				<input type="text" bind:value={label} maxlength="100" placeholder="e.g. Trip photos" />
			</label>

			<div class="ul-label" id="ul-files">Files</div>
			<div class="ul-chips" role="radiogroup" aria-labelledby="ul-files">
				{#each FILE_COUNTS as n}
					<button type="button" role="radio" aria-checked={maxFiles === n} class="ul-chip" class:on={maxFiles === n} onclick={() => (maxFiles = n)}>
						{n === 0 ? 'Unlimited' : n}
					</button>
				{/each}
			</div>

			<div class="ul-label" id="ul-window">Open for</div>
			<div class="ul-chips" role="radiogroup" aria-labelledby="ul-window">
				{#each WINDOWS as w}
					<button type="button" role="radio" aria-checked={windowHours === w.h} class="ul-chip" class:on={windowHours === w.h} onclick={() => (windowHours = w.h)}>
						{w.label}
					</button>
				{/each}
			</div>

			<div class="ul-label" id="ul-size">Max size per file</div>
			<div class="ul-chips" role="radiogroup" aria-labelledby="ul-size">
				{#each SIZES_MB as mb}
					<button type="button" role="radio" aria-checked={maxMb === mb} class="ul-chip" class:on={maxMb === mb} onclick={() => (maxMb = mb)}>
						{sizeLabel(mb)}
					</button>
				{/each}
			</div>

			{#if error}<p class="ul-err">{error}</p>{/if}

			<div class="ul-foot">
				<button type="button" class="ul-btn" onclick={onClose}>Cancel</button>
				<button type="button" class="ul-btn primary" onclick={create} disabled={busy}>
					{busy ? 'Creating…' : 'Create link'}
				</button>
			</div>
		{/if}
	</div>
</div>

<style>
	.ul-bg {
		position: fixed;
		inset: 0;
		z-index: 170;
		background: rgba(12, 11, 14, 0.64);
		backdrop-filter: blur(4px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 1rem;
	}
	.ul-dialog {
		width: min(480px, 100%);
		max-height: calc(100dvh - 2rem);
		overflow-y: auto;
		box-sizing: border-box;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-md);
		color: var(--mp-text);
		padding: 1.15rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.ul-head h3 {
		margin: 0 0 0.2rem;
		font-size: 1rem;
	}
	.ul-head p,
	.ul-note {
		margin: 0;
		font-size: 0.78rem;
		color: var(--mp-text-muted);
	}
	.ul-field {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		font-size: 0.74rem;
		color: var(--mp-text-muted);
	}
	.ul-field em {
		font-style: normal;
		opacity: 0.8;
	}
	.ul-field select,
	.ul-field input {
		padding: 0.5rem 0.6rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.86rem;
	}
	.ul-label {
		font-size: 0.74rem;
		color: var(--mp-text-muted);
		margin-bottom: -0.35rem;
	}
	.ul-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	.ul-chip {
		min-width: 2.6rem;
		padding: 0.45rem 0.6rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.78rem;
		font-weight: 600;
		cursor: pointer;
	}
	.ul-chip.on {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		border-color: var(--mp-btn-bg);
	}
	.ul-done {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.5rem 0.6rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
		min-width: 0;
	}
	.ul-done code {
		flex: 1;
		min-width: 0;
		overflow-x: auto;
		white-space: nowrap;
		font-size: 0.76rem;
		user-select: all;
	}
	.ul-qr {
		margin: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.35rem;
	}
	.ul-qr img {
		width: 180px;
		height: 180px;
		border-radius: var(--r-sm);
		background: #fff;
		image-rendering: pixelated;
	}
	.ul-qr figcaption {
		font-size: 0.74rem;
		color: var(--mp-text-muted);
	}
	.ul-err {
		margin: 0;
		font-size: 0.8rem;
		color: var(--mp-red);
	}
	.ul-foot {
		display: flex;
		justify-content: flex-end;
		flex-wrap: wrap;
		gap: 0.45rem;
		margin-top: 0.25rem;
	}
	.ul-btn {
		padding: 0.5rem 0.8rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.8rem;
		cursor: pointer;
	}
	.ul-btn:hover:not(:disabled) {
		border-color: var(--mp-accent);
		color: var(--mp-accent);
	}
	.ul-btn.primary {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		border-color: var(--mp-btn-bg);
		font-weight: 600;
	}
	.ul-btn:disabled {
		opacity: 0.6;
		cursor: default;
	}
</style>
