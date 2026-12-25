<script lang="ts">
	import QRCode from 'qrcode';
	import ShareSheetSteps from './ShareSheetSteps.svelte';
	import { PRESETS, keyKind, keyUrl, matchPreset, permSummary, type KeyRow, type KeyTarget, type Preset, type PresetGroup, type Scope } from './keys';

	interface FolderRef {
		id: string;
		parent_id: string;
		name: string;
	}

	interface Props {
		folders: FolderRef[];
		/** What the new link points at. */
		target: KeyTarget;
		/** Let the owner pick a different folder (the generic "new link" entry points). */
		pickFolder?: boolean;
		preset?: Preset;
		/** Quick setups to offer: file links (default) or tool keys (Studio / TeX API). */
		presetGroup?: PresetGroup;
		/** Every key the owner has; the dialog lists the ones for this target. */
		keys: KeyRow[];
		/** Open straight into editing this key. */
		editing?: KeyRow | null;
		onClose: () => void;
		/** After a key is created, changed or revoked, so the caller can reload its list. */
		onChanged: () => void;
		toast: (msg: string, kind?: 'ok' | 'err' | 'info') => void;
	}

	let { folders, target, pickFolder = false, preset = 'view', presetGroup = 'files', keys, editing = null, onClose, onChanged, toast }: Props = $props();

	const FILE_COUNTS = [1, 2, 5, 10, 25, 100, 0] as const; // 0 = unlimited
	const WINDOWS = [
		{ h: 0, label: 'Never' },
		{ h: 1, label: '1 hour' },
		{ h: 24, label: '1 day' },
		{ h: 72, label: '3 days' },
		{ h: 168, label: '1 week' },
		{ h: 720, label: '30 days' }
	] as const;
	const SIZES_MB = [10, 20, 50, 100, 250, 500, 1024, 2048] as const;

	// svelte-ignore state_referenced_locally
	const startKey = editing;
	// svelte-ignore state_referenced_locally
	let folderId = $state(target.type === 'folder' ? target.id : '');
	// svelte-ignore state_referenced_locally
	const isFile = target.type === 'file';
	// svelte-ignore state_referenced_locally
	const initial = startKey
		? { view: startKey.can_view, add: !!startKey.can_add, edit: startKey.can_edit, del: startKey.can_delete, convert: !!startKey.can_convert, tex: !!startKey.can_tex }
		: PRESETS[isFile && PRESETS[preset].perms.add ? 'view' : preset].perms;

	let view = $state<Scope>(initial.view);
	let add = $state(initial.add);
	let edit = $state<Scope>(initial.edit);
	let del = $state<Scope>(initial.del);
	let convert = $state(initial.convert);
	let tex = $state(initial.tex);
	let maxFiles = $state<number>(startKey ? startKey.max_files : 5);
	let maxMb = $state<number>(startKey?.max_file_bytes ? Math.round(startKey.max_file_bytes / (1024 * 1024)) : 100);
	// svelte-ignore state_referenced_locally
	// Share links and API keys default to no expiry; upload links to a day.
	let windowHours = $state<number>(startKey ? 0 : preset === 'view' || PRESETS[preset].group === 'tools' ? 0 : 24);
	let keepExpiry = $state(!!startKey);
	let label = $state(startKey?.label ?? '');
	let busy = $state(false);
	let error = $state('');
	let doneToken = $state('');
	let qr = $state('');

	/** Existing keys for this target (folder picked or fixed file). */
	const targetKeys = $derived(
		keys.filter((k) => k.target_type === target.type && k.target_id === (isFile ? target.id : folderId))
	);
	/** Set once the owner picks a screen; until then, show the target's links if it has any (they may load after opening). */
	let chosenMode = $state<'list' | 'form' | 'done' | null>(null);
	// svelte-ignore state_referenced_locally
	const autoList = !startKey && !pickFolder;
	const mode = $derived(chosenMode ?? (autoList && targetKeys.length > 0 ? 'list' : 'form'));
	let editingKey = $state<KeyRow | null>(startKey);

	const activePreset = $derived(matchPreset({ view, add, edit, del, convert, tex }, target.type));
	const usesSize = $derived(add || edit !== 'none' || convert || tex);
	const targetName = $derived(
		isFile ? target.name : folderId ? folders.find((f) => f.id === folderId)?.name || target.name || 'Folder' : 'My Drive'
	);
	const summary = $derived(
		permSummary({ can_view: view, can_add: add ? 1 : 0, can_edit: edit, can_delete: del, can_convert: convert ? 1 : 0, can_tex: tex ? 1 : 0, max_files: maxFiles, max_file_bytes: maxMb * 1024 * 1024, files_used: 0 })
	);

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

	function applyPreset(p: Preset) {
		const d = PRESETS[p].perms;
		view = d.view;
		add = d.add;
		edit = d.edit;
		del = d.del;
		convert = d.convert;
		tex = d.tex;
		if (!editingKey) windowHours = p === 'view' || PRESETS[p].group === 'tools' ? 0 : 24;
	}

	function setAdd(on: boolean) {
		add = on;
		// "Added with this link" only exists while the link can add files.
		if (!on) {
			if (view === 'own') view = 'none';
			if (edit === 'own') edit = 'none';
			if (del === 'own') del = 'none';
		}
	}

	function sizeLabel(mb: number): string {
		return mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`;
	}

	function fmtWhen(ts: number): string {
		return new Date(ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
	}

	async function post(body: Record<string, unknown>) {
		const res = await fetch('/cosmo/api', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body)
		});
		const data = (await res.json().catch(() => ({}))) as { ok?: boolean; token?: string; error?: string };
		if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
		return data;
	}

	async function save() {
		busy = true;
		error = '';
		try {
			const body = {
				target_type: target.type,
				target_id: isFile ? target.id : folderId,
				label,
				view,
				add,
				edit,
				delete: del,
				convert,
				tex,
				max_files: maxFiles,
				max_file_mb: maxMb,
				window_hours: windowHours,
				keep_expiry: !!editingKey && keepExpiry
			};
			if (editingKey) {
				await post({ action: 'update_key', token: editingKey.token, ...body });
				toast('Link updated', 'ok');
				onChanged();
				editingKey = null;
				chosenMode = targetKeys.length ? 'list' : 'form';
				if (startKey) onClose();
				return;
			}
			const data = await post({ action: 'create_key', ...body });
			doneToken = data.token || '';
			chosenMode = 'done';
			onChanged();
			QRCode.toDataURL(keyUrl(doneToken), { margin: 1, width: 360, errorCorrectionLevel: 'M' })
				.then((d) => (qr = d))
				.catch(() => {});
			try {
				await navigator.clipboard.writeText(keyUrl(doneToken));
				toast('Link copied', 'ok');
			} catch {
				toast('Link created', 'ok');
			}
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	async function copy(token: string) {
		try {
			await navigator.clipboard.writeText(keyUrl(token));
			toast('Copied', 'ok');
		} catch {
			toast('Couldn’t copy; select the link and copy it', 'err');
		}
	}

	async function revoke(k: KeyRow) {
		try {
			await post({ action: 'revoke_key', token: k.token });
			toast('Link revoked. Files already sent stay in your drive.', 'info');
			onChanged();
		} catch (e) {
			toast(`Couldn’t revoke: ${e instanceof Error ? e.message : e}`, 'err');
		}
	}

	function startEdit(k: KeyRow) {
		editingKey = k;
		view = k.can_view;
		add = !!k.can_add;
		edit = k.can_edit;
		del = k.can_delete;
		convert = !!k.can_convert;
		tex = !!k.can_tex;
		maxFiles = k.max_files;
		maxMb = k.max_file_bytes ? Math.round(k.max_file_bytes / (1024 * 1024)) : 100;
		keepExpiry = true;
		windowHours = 0;
		label = k.label;
		chosenMode = 'form';
	}

	function newLink() {
		editingKey = null;
		applyPreset(isFile ? 'view' : preset);
		label = '';
		keepExpiry = false;
		chosenMode = 'form';
	}
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onClose()} />

{#snippet scopeRow(name: string, hint: string, value: Scope, set: (s: Scope) => void)}
	<div class="km-row">
		<div class="km-row-label">
			<span>{name}</span>
			<em>{hint}</em>
		</div>
		<div class="km-seg" role="radiogroup" aria-label={name}>
			<button type="button" role="radio" aria-checked={value === 'none'} class:on={value === 'none'} onclick={() => set('none')}>No</button>
			{#if !isFile}
				<button type="button" role="radio" aria-checked={value === 'own'} class:on={value === 'own'} disabled={!add} title={add ? '' : 'Turn on adding first'} onclick={() => set('own')}>Added here</button>
			{/if}
			<button type="button" role="radio" aria-checked={value === 'all'} class:on={value === 'all'} onclick={() => set('all')}>{isFile ? 'Yes' : 'Everything'}</button>
		</div>
	</div>
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="km-bg" onclick={onClose}>
	<div class="km-dialog" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="km-title" tabindex="-1">
		<div class="km-head">
			<h3 id="km-title">
				{#if mode === 'form' && editingKey}Edit {presetGroup === 'tools' ? 'key' : 'link'}{:else if mode === 'done'}{presetGroup === 'tools' ? 'Key' : 'Link'} ready{:else if presetGroup === 'tools'}New API key{:else}Links for “{targetName}”{/if}
			</h3>
			<p>Anyone with a link can do what it allows, without signing in.</p>
		</div>

		{#if mode === 'list'}
			<ul class="km-keys">
				{#each targetKeys as k (k.token)}
					<li class:dim={k.status !== 'active'}>
						<div class="km-key-top">
							<span class="km-tag">{keyKind(k)}</span>
							<strong>{k.label || permSummary(k)}</strong>
						</div>
						<div class="km-key-meta">
							{#if k.label}{permSummary(k)} ·{/if}
							{k.status === 'expired' ? 'expired' : k.status === 'full' ? 'full' : k.expires_at ? `until ${fmtWhen(k.expires_at)}` : 'no expiry'}
						</div>
						<div class="km-key-acts">
							<button type="button" class="km-btn" onclick={() => copy(k.token)}>Copy</button>
							<button type="button" class="km-btn" onclick={() => startEdit(k)}>Edit</button>
							<button type="button" class="km-btn danger" onclick={() => revoke(k)}>Revoke</button>
						</div>
						{#if k.can_add && k.status === 'active'}<ShareSheetSteps token={k.token} closes={!!k.expires_at} />{/if}
					</li>
				{/each}
			</ul>
			<div class="km-foot">
				<button type="button" class="km-btn" onclick={onClose}>Close</button>
				<button type="button" class="km-btn primary" onclick={newLink}>New link</button>
			</div>
		{:else if mode === 'done'}
			<div class="km-url">
				<code>{keyUrl(doneToken)}</code>
				<button type="button" class="km-btn primary" onclick={() => copy(doneToken)}>Copy</button>
			</div>
			{#if qr}
				<figure class="km-qr">
					<img src={qr} alt="QR code for the link" width="180" height="180" />
					<figcaption>Scan to open the link on another phone</figcaption>
				</figure>
			{/if}
			<p class="km-note">
				{targetName}: {summary}.
				{windowHours ? `Closes ${fmtWhen(Date.now() + windowHours * 3600_000)}.` : 'No expiry.'} Manage it under Links and keys.
			</p>
			{#if add && presetGroup === 'files'}<ShareSheetSteps token={doneToken} closes={windowHours > 0} />{/if}
			<div class="km-foot">
				<button type="button" class="km-btn" onclick={newLink}>Make another</button>
				<button type="button" class="km-btn primary" onclick={onClose}>Done</button>
			</div>
		{:else}
			{#if pickFolder && !editingKey && (presetGroup === 'files' || add)}
				<label class="km-field">
					<span>{presetGroup === 'tools' ? 'Save results into' : 'Folder'}</span>
					<select bind:value={folderId}>
						<option value="">My Drive</option>
						{#each folderOptions as f (f.id)}
							<option value={f.id}>{f.path}</option>
						{/each}
					</select>
				</label>
			{/if}

			<div class="km-presets" role="group" aria-label="Quick setups">
				{#each Object.entries(PRESETS) as [name, p] (name)}
					{#if p.group === presetGroup && !(isFile && p.perms.add)}
						<button type="button" class="km-preset" class:on={activePreset === name} onclick={() => applyPreset(name as Preset)}>
							<strong>{p.label}</strong>
							<span>{p.hint}</span>
						</button>
					{/if}
				{/each}
			</div>

			<div class="km-perms">
				{@render scopeRow('View', 'see and download', view, (s) => (view = s))}
				{#if !isFile}
					<div class="km-row">
						<div class="km-row-label">
							<span>Add files</span>
							<em>upload into this folder</em>
						</div>
						<div class="km-seg" role="radiogroup" aria-label="Add files">
							<button type="button" role="radio" aria-checked={!add} class:on={!add} onclick={() => setAdd(false)}>No</button>
							<button type="button" role="radio" aria-checked={add} class:on={add} onclick={() => setAdd(true)}>Yes</button>
						</div>
					</div>
				{/if}
				{@render scopeRow('Edit', 'replace contents, rename', edit, (s) => (edit = s))}
				{@render scopeRow('Delete', 'moves to your trash', del, (s) => (del = s))}
				<div class="km-row">
					<div class="km-row-label">
						<span>Studio</span>
						<em>convert, transcribe, OCR on the rig's GPU{add && !isFile ? '; can save results here' : ''}</em>
					</div>
					<div class="km-seg" role="radiogroup" aria-label="Studio">
						<button type="button" role="radio" aria-checked={!convert} class:on={!convert} onclick={() => (convert = false)}>No</button>
						<button type="button" role="radio" aria-checked={convert} class:on={convert} onclick={() => (convert = true)}>Yes</button>
					</div>
				</div>
				<div class="km-row">
					<div class="km-row-label">
						<span>TeX</span>
						<em>compile .tex or .zip to PDF on the rig{add && !isFile ? '; can save PDFs here' : ''}</em>
					</div>
					<div class="km-seg" role="radiogroup" aria-label="TeX">
						<button type="button" role="radio" aria-checked={!tex} class:on={!tex} onclick={() => (tex = false)}>No</button>
						<button type="button" role="radio" aria-checked={tex} class:on={tex} onclick={() => (tex = true)}>Yes</button>
					</div>
				</div>
			</div>

			{#if add}
				<div class="km-label" id="km-files">Files that can be added</div>
				<div class="km-chips" role="radiogroup" aria-labelledby="km-files">
					{#each FILE_COUNTS as n}
						<button type="button" role="radio" aria-checked={maxFiles === n} class="km-chip" class:on={maxFiles === n} onclick={() => (maxFiles = n)}>
							{n === 0 ? 'Unlimited' : n}
						</button>
					{/each}
				</div>
			{/if}
			{#if usesSize}
				<div class="km-label" id="km-size">Max size per file</div>
				<div class="km-chips" role="radiogroup" aria-labelledby="km-size">
					{#each SIZES_MB as mb}
						<button type="button" role="radio" aria-checked={maxMb === mb} class="km-chip" class:on={maxMb === mb} onclick={() => (maxMb = mb)}>
							{sizeLabel(mb)}
						</button>
					{/each}
				</div>
			{/if}

			<div class="km-label" id="km-window">Expires</div>
			<div class="km-chips" role="radiogroup" aria-labelledby="km-window">
				{#if editingKey}
					<button type="button" role="radio" aria-checked={keepExpiry} class="km-chip" class:on={keepExpiry} onclick={() => (keepExpiry = true)}>
						{editingKey.expires_at ? `Keep (${fmtWhen(editingKey.expires_at)})` : 'Keep (never)'}
					</button>
				{/if}
				{#each WINDOWS as w}
					<button
						type="button"
						role="radio"
						aria-checked={!keepExpiry && windowHours === w.h}
						class="km-chip"
						class:on={!keepExpiry && windowHours === w.h}
						onclick={() => ((windowHours = w.h), (keepExpiry = false))}
					>
						{w.label}
					</button>
				{/each}
			</div>

			<label class="km-field">
				<span>{presetGroup === 'tools' ? 'Name' : 'Title shown on the page'} <em>(optional)</em></span>
				<input type="text" bind:value={label} maxlength="100" placeholder={presetGroup === 'tools' ? 'e.g. Duet TeX' : 'e.g. Trip photos'} />
			</label>

			<p class="km-note">{summary || 'Pick at least one permission.'}{usesSize ? '' : ''}</p>
			{#if error}<p class="km-err">{error}</p>{/if}

			<div class="km-foot">
				<button
					type="button"
					class="km-btn"
					onclick={() => (startKey ? onClose() : editingKey || targetKeys.length ? ((editingKey = null), (chosenMode = targetKeys.length ? 'list' : 'form')) : onClose())}
				>
					{editingKey || targetKeys.length ? 'Back' : 'Cancel'}
				</button>
				<button type="button" class="km-btn primary" onclick={save} disabled={busy || !summary}>
					{busy ? 'Saving…' : editingKey ? 'Save changes' : presetGroup === 'tools' ? 'Create key' : 'Create link'}
				</button>
			</div>
		{/if}
	</div>
</div>

<style>
	.km-bg {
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
	.km-dialog {
		width: min(520px, 100%);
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
	.km-head h3 {
		margin: 0 0 0.2rem;
		font-size: 1rem;
		word-break: break-word;
	}
	.km-head p,
	.km-note {
		margin: 0;
		font-size: 0.78rem;
		color: var(--mp-text-muted);
	}
	.km-err {
		margin: 0;
		font-size: 0.8rem;
		color: var(--mp-red);
	}
	.km-field {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		font-size: 0.74rem;
		color: var(--mp-text-muted);
	}
	.km-field em,
	.km-row-label em {
		font-style: normal;
		opacity: 0.8;
	}
	.km-field select,
	.km-field input {
		padding: 0.5rem 0.6rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.86rem;
	}
	.km-presets {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.4rem;
	}
	.km-preset {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.1rem;
		padding: 0.5rem 0.6rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		text-align: left;
		cursor: pointer;
	}
	.km-preset strong {
		font-size: 0.8rem;
	}
	.km-preset span {
		font-size: 0.7rem;
		color: var(--mp-text-muted);
	}
	.km-preset.on {
		border-color: var(--mp-accent);
		box-shadow: 0 0 0 1px var(--mp-accent) inset;
	}
	.km-perms {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		padding: 0.6rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
	}
	.km-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.km-row-label {
		display: flex;
		flex-direction: column;
		font-size: 0.8rem;
		font-weight: 600;
	}
	.km-row-label em {
		font-size: 0.7rem;
		font-weight: 400;
		color: var(--mp-text-muted);
	}
	.km-seg {
		display: flex;
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-sm);
		overflow: hidden;
	}
	.km-seg button {
		padding: 0.35rem 0.6rem;
		border: none;
		border-left: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.74rem;
		font-weight: 600;
		cursor: pointer;
	}
	.km-seg button:first-child {
		border-left: none;
	}
	.km-seg button.on {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
	}
	.km-seg button:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}
	.km-label {
		font-size: 0.74rem;
		color: var(--mp-text-muted);
		margin-bottom: -0.35rem;
	}
	.km-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	.km-chip {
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
	.km-chip.on {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		border-color: var(--mp-btn-bg);
	}
	.km-keys {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}
	.km-keys li {
		padding: 0.55rem 0.65rem;
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		background: var(--mp-bg);
		min-width: 0;
	}
	.km-keys li.dim {
		opacity: 0.6;
	}
	.km-key-top {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		min-width: 0;
	}
	.km-key-top strong {
		font-size: 0.84rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.km-tag {
		flex: none;
		padding: 0.05rem 0.35rem;
		border-radius: 4px;
		background: var(--mp-bg-subtle, var(--mp-border));
		font: 700 0.62rem var(--ui-font);
		letter-spacing: 0.04em;
	}
	.km-key-meta {
		margin-top: 0.15rem;
		font-size: 0.74rem;
		color: var(--mp-text-muted);
	}
	.km-key-acts {
		display: flex;
		gap: 0.35rem;
		margin-top: 0.4rem;
	}
	.km-url {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.5rem 0.6rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
		min-width: 0;
	}
	.km-url code {
		flex: 1;
		min-width: 0;
		overflow-x: auto;
		white-space: nowrap;
		font-size: 0.76rem;
		user-select: all;
	}
	.km-qr {
		margin: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.35rem;
	}
	.km-qr img {
		width: 180px;
		height: 180px;
		border-radius: var(--r-sm);
		background: #fff;
		image-rendering: pixelated;
	}
	.km-qr figcaption {
		font-size: 0.74rem;
		color: var(--mp-text-muted);
	}
	.km-foot {
		display: flex;
		justify-content: flex-end;
		flex-wrap: wrap;
		gap: 0.45rem;
		margin-top: 0.25rem;
	}
	.km-btn {
		padding: 0.45rem 0.8rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.8rem;
		cursor: pointer;
	}
	.km-btn:hover:not(:disabled) {
		border-color: var(--mp-accent);
		color: var(--mp-accent);
	}
	.km-btn.primary {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		border-color: var(--mp-btn-bg);
		font-weight: 600;
	}
	.km-btn.danger {
		color: var(--mp-red);
	}
	.km-btn:disabled {
		opacity: 0.6;
		cursor: default;
	}
</style>
