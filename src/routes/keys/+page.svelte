<script lang="ts">
	import { onMount } from 'svelte';
	import SiteBar from '../../lib/bloom/SiteBar.svelte';
	import KeyModal from '../../lib/cosmo/KeyModal.svelte';
	import { isToolKey, keyKind, keyUrl, permSummary, type KeyRow, type KeyTarget, type Preset, type PresetGroup } from '../../lib/cosmo/keys';

	type Filter = 'all' | 'files' | 'tools' | 'closed';
	interface FolderRef {
		id: string;
		parent_id: string;
		name: string;
	}

	let ownerChecked = $state(false);
	let isOwner = $state(false);
	let keys = $state<KeyRow[]>([]);
	let folders = $state<FolderRef[]>([]);
	let loading = $state(true);
	let filter = $state<Filter>('all');
	let toastMsg = $state('');
	let toastKind = $state<'ok' | 'err' | 'info'>('info');
	let toastTimer: ReturnType<typeof setTimeout> | undefined;
	let dialog = $state<{ target: KeyTarget; preset: Preset; group: PresetGroup; pickFolder: boolean; editing: KeyRow | null } | null>(null);
	let confirmRevoke = $state<string | null>(null);

	function toast(msg: string, kind: 'ok' | 'err' | 'info' = 'info') {
		toastMsg = msg;
		toastKind = kind;
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => (toastMsg = ''), 3500);
	}

	async function load() {
		try {
			const [k, list] = (await Promise.all([
				fetch('/cosmo/api?action=keys', { cache: 'no-store' }).then((r) => r.json()),
				fetch('/cosmo/api?action=list&view=drive', { cache: 'no-store' }).then((r) => r.json())
			])) as [{ ok?: boolean; keys?: KeyRow[] }, { ok?: boolean; all_folders?: FolderRef[] }];
			if (k?.ok) keys = k.keys || [];
			if (list?.ok) folders = list.all_folders || [];
		} catch {
			toast('Couldn’t load keys', 'err');
		} finally {
			loading = false;
		}
	}

	onMount(async () => {
		try {
			const me = (await fetch('/api/auth?action=me', { cache: 'no-store' }).then((r) => r.json())) as { isOwner?: boolean };
			isOwner = !!me.isOwner;
		} catch {
			isOwner = false;
		}
		ownerChecked = true;
		if (isOwner) await load();
		else loading = false;
	});

	const counts = $derived({
		all: keys.length,
		files: keys.filter((k) => !isToolKey(k)).length,
		tools: keys.filter((k) => isToolKey(k)).length,
		closed: keys.filter((k) => k.status !== 'active').length
	});

	const shown = $derived(
		keys.filter((k) =>
			filter === 'all' ? true : filter === 'files' ? !isToolKey(k) : filter === 'tools' ? isToolKey(k) : k.status !== 'active'
		)
	);

	function newCosmoLink() {
		dialog = { target: { type: 'folder', id: '', name: 'My Drive' }, preset: 'view', group: 'files', pickFolder: true, editing: null };
	}

	function newApiKey() {
		dialog = { target: { type: 'folder', id: '', name: 'My Drive' }, preset: 'tex_api', group: 'tools', pickFolder: true, editing: null };
	}

	function edit(k: KeyRow) {
		dialog = {
			target: { type: k.target_type, id: k.target_id, name: k.target_name },
			preset: 'view',
			group: isToolKey(k) ? 'tools' : 'files',
			pickFolder: false,
			editing: k
		};
	}

	async function copy(k: KeyRow) {
		try {
			await navigator.clipboard.writeText(keyUrl(k.token));
			toast(isToolKey(k) ? 'Copied the key’s page link (its token is the API key)' : 'Copied link', 'ok');
		} catch {
			toast('Couldn’t copy', 'err');
		}
	}

	async function revoke(k: KeyRow) {
		try {
			const res = await fetch('/cosmo/api', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'revoke_key', token: k.token })
			});
			const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
			if (!res.ok || !d.ok) throw new Error(d.error || `HTTP ${res.status}`);
			toast('Revoked. Files already sent stay in your drive.', 'info');
			await load();
		} catch (e) {
			toast(`Couldn’t revoke: ${e instanceof Error ? e.message : e}`, 'err');
		} finally {
			confirmRevoke = null;
		}
	}

	function when(k: KeyRow): string {
		if (k.status === 'expired') return `expired ${new Date(k.expires_at).toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
		if (k.status === 'full') return 'full';
		if (!k.expires_at) return 'no expiry';
		return `until ${new Date(k.expires_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
	}

	function where(k: KeyRow): string {
		if (!k.target_ok) return `deleted ${k.target_type}`;
		if (isToolKey(k)) return k.can_add ? `saves to ${k.target_name || 'My Drive'}` : 'no file access';
		return k.target_name || 'My Drive';
	}

	function created(k: KeyRow): string {
		return new Date(k.created_at).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
	}
</script>

<svelte:head>
	<title>Keys · peckhamr.com</title>
</svelte:head>

<div class="keys-app">
	<SiteBar title="Keys" accent="access">
		{#if isOwner}
			<a class="sb-link" href="/cosmo/">Cosmo</a>
			<a class="sb-link" href="/studio/">Studio</a>
		{/if}
	</SiteBar>

	<main class="main">
		{#if !ownerChecked || loading}
			<div class="card center">Loading…</div>
		{:else if !isOwner}
			<div class="card center">
				Keys are managed by the owner. <a href="/cosmo/">Sign in through Cosmo</a>.
			</div>
		{:else}
			<section class="intro card">
				<div>
					<h1>Keys</h1>
					<p>
						Every link and API key in one place. A key can share or collect files in Cosmo, and run Studio or TeX jobs on
						the rig. Anyone holding one can do exactly what it allows, without signing in.
					</p>
				</div>
				<div class="new">
					<button type="button" class="new-card" onclick={newCosmoLink}>
						<strong>+ Cosmo link</strong>
						<span>Share a folder, or let people send you files</span>
					</button>
					<button type="button" class="new-card" onclick={newApiKey}>
						<strong>+ API key</strong>
						<span>TeX to PDF or Studio jobs for a script or service</span>
					</button>
				</div>
			</section>

			<div class="filters" role="tablist" aria-label="Show">
				{#each [['all', 'All'], ['files', 'Cosmo links'], ['tools', 'API keys'], ['closed', 'Expired or full']] as [id, label]}
					<button type="button" role="tab" aria-selected={filter === id} class:on={filter === id} onclick={() => (filter = id as Filter)}>
						{label} <span class="n">{counts[id as Filter]}</span>
					</button>
				{/each}
			</div>

			{#if shown.length === 0}
				<div class="card center muted">
					{filter === 'tools' ? 'No API keys yet.' : filter === 'files' ? 'No Cosmo links yet.' : filter === 'closed' ? 'Nothing expired or full.' : 'No keys yet.'}
				</div>
			{:else}
				<ul class="rows">
					{#each shown as k (k.token)}
						<li class="row" class:dim={k.status !== 'active'}>
							<div class="r-main">
								<span class="tag" class:tool={isToolKey(k)}>{isToolKey(k) ? 'API' : keyKind(k)}</span>
								<strong class="r-name">{k.label || k.target_name || 'Link'}</strong>
								<span class="r-where">{where(k)}</span>
							</div>
							<div class="r-perms">{permSummary(k)}</div>
							<div class="r-meta">
								<span>{when(k)}</span>
								{#if k.download_count > 0}<span>{k.download_count} downloads</span>{/if}
								{#if k.in_progress > 0}<span>{k.in_progress} uploading</span>{/if}
								<span>made {created(k)}</span>
							</div>
							<div class="r-acts">
								{#if confirmRevoke === k.token}
									<span class="ask">Revoke this {isToolKey(k) ? 'key' : 'link'}?</span>
									<button type="button" class="btn danger" onclick={() => revoke(k)}>Revoke</button>
									<button type="button" class="btn" onclick={() => (confirmRevoke = null)}>Keep</button>
								{:else}
									{#if k.status !== 'expired'}<button type="button" class="btn" onclick={() => copy(k)}>Copy</button>{/if}
									<a class="btn" href={keyUrl(k.token)} target="_blank" rel="noopener">Open</a>
									<button type="button" class="btn" onclick={() => edit(k)}>Edit</button>
									<button type="button" class="btn danger" onclick={() => (confirmRevoke = k.token)}>{k.status === 'expired' ? 'Remove' : 'Revoke'}</button>
								{/if}
							</div>
						</li>
					{/each}
				</ul>
			{/if}
		{/if}
	</main>

	{#if toastMsg}<div class="toast {toastKind}" role="status">{toastMsg}</div>{/if}
</div>

{#if dialog}
	<KeyModal
		{folders}
		target={dialog.target}
		preset={dialog.preset}
		presetGroup={dialog.group}
		pickFolder={dialog.pickFolder}
		editing={dialog.editing}
		{keys}
		onClose={() => (dialog = null)}
		onChanged={() => void load()}
		{toast}
	/>
{/if}

<style>
	.keys-app {
		min-height: 100vh;
		color: var(--mp-text);
	}
	.main {
		max-width: 920px;
		margin: 1.2rem auto 3rem;
		padding: 0 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
	}
	.sb-link {
		font: 500 0.8rem var(--ui-font);
		color: var(--mp-text-muted);
		text-decoration: none;
		margin-right: 0.6rem;
	}
	.sb-link:hover {
		color: var(--mp-text);
	}
	.card {
		background: var(--card);
		border-radius: 22px;
		padding: clamp(1rem, 3vw, 1.5rem);
	}
	.center {
		text-align: center;
		padding: 2.2rem 1rem;
	}
	.muted {
		color: var(--mp-text-muted);
	}
	.center a {
		color: inherit;
	}
	.intro {
		display: grid;
		grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
		gap: 1rem;
		align-items: center;
	}
	h1 {
		margin: 0 0 0.35rem;
		font-family: var(--serif);
		font-weight: 400;
		font-size: clamp(1.8rem, 4vw, 2.3rem);
		line-height: 1.05;
	}
	.intro p {
		margin: 0;
		font: 400 0.86rem/1.5 var(--ui-font);
		color: var(--mp-text-muted);
	}
	.new {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.new-card {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.15rem;
		padding: 0.7rem 0.85rem;
		border-radius: 14px;
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		text-align: left;
		cursor: pointer;
	}
	.new-card:hover {
		border-color: var(--mp-accent);
	}
	.new-card strong {
		font-size: 0.9rem;
	}
	.new-card span {
		font-size: 0.76rem;
		color: var(--mp-text-muted);
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
	}
	.filters button {
		padding: 0.4rem 0.75rem;
		border-radius: 999px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
		color: var(--mp-text-muted);
		font: 600 0.78rem var(--ui-font);
		cursor: pointer;
	}
	.filters button.on {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		border-color: var(--mp-btn-bg);
	}
	.n {
		opacity: 0.7;
		font-weight: 500;
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.row {
		background: var(--card);
		border-radius: 16px;
		padding: 0.75rem 0.9rem;
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 0.25rem 0.8rem;
		align-items: center;
	}
	.row.dim {
		opacity: 0.6;
	}
	.r-main {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-width: 0;
	}
	.tag {
		flex: none;
		padding: 0.08rem 0.4rem;
		border-radius: 5px;
		background: var(--mp-bg-subtle, var(--mp-border));
		font: 700 0.64rem var(--ui-font);
		letter-spacing: 0.04em;
	}
	.tag.tool {
		background: color-mix(in srgb, var(--mp-accent) 18%, transparent);
		color: var(--mp-accent);
	}
	.r-name {
		font: 600 0.92rem var(--ui-font);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.r-where {
		font: 400 0.78rem var(--ui-font);
		color: var(--mp-text-muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.r-perms,
	.r-meta {
		grid-column: 1;
		font: 400 0.78rem var(--ui-font);
		color: var(--mp-text-muted);
	}
	.r-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 0.2rem 0.8rem;
		font-size: 0.74rem;
	}
	.r-acts {
		grid-column: 2;
		grid-row: 1 / span 3;
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		align-items: center;
		gap: 0.35rem;
	}
	.ask {
		font: 500 0.78rem var(--ui-font);
	}
	.btn {
		padding: 0.35rem 0.7rem;
		border-radius: 8px;
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font: 500 0.78rem var(--ui-font);
		text-decoration: none;
		cursor: pointer;
	}
	.btn:hover {
		border-color: var(--mp-accent);
	}
	.btn.danger {
		color: var(--mp-red);
	}
	.toast {
		position: fixed;
		left: 50%;
		bottom: 1.2rem;
		transform: translateX(-50%);
		max-width: calc(100% - 2rem);
		padding: 0.55rem 0.9rem;
		border-radius: 10px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg-elevated, var(--mp-bg));
		font: 500 0.82rem var(--ui-font);
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.15);
		z-index: 200;
	}
	.toast.ok {
		border-color: var(--mp-green, #2a8a4a);
	}
	.toast.err {
		border-color: var(--mp-red);
		color: var(--mp-red);
	}
	@media (max-width: 720px) {
		.intro {
			grid-template-columns: minmax(0, 1fr);
		}
		.row {
			grid-template-columns: minmax(0, 1fr);
		}
		.r-acts {
			grid-column: 1;
			grid-row: auto;
			justify-content: flex-start;
			margin-top: 0.3rem;
		}
		.sb-link {
			display: none;
		}
	}
</style>
