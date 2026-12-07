<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';

	interface SharedFile {
		id: string;
		name: string;
		mime_type: string;
		size_bytes: number;
		description?: string;
		updated_at: number;
	}

	let loading = $state(true);
	let error = $state('');
	let targetType = $state<'file' | 'folder'>('file');
	let file = $state<SharedFile | null>(null);
	let folder = $state<{ id: string; name: string } | null>(null);
	let files = $state<SharedFile[]>([]);
	let shareMeta = $state<{ expires_at: number; download_count: number; label: string } | null>(null);
	let textPreview = $state('');

	const token = $derived(page.params.token || '');

	function fmtBytes(b: number): string {
		if (!b) return '0 B';
		if (b < 1024) return `${b} B`;
		if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
		if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(2)} MB`;
		return `${(b / 1024 ** 3).toFixed(2)} GB`;
	}

	function fileUrl(fileId?: string, download = false): string {
		const params = new URLSearchParams({ action: 'share_download', token });
		if (fileId) params.set('file_id', fileId);
		if (download) params.set('download', '1');
		return `/cosmo/api?${params}`;
	}

	function isTextLike(mime: string, name: string): boolean {
		return (
			mime.startsWith('text/') ||
			mime === 'application/json' ||
			/\.(md|txt|json|py|ts|js|nix|sh|yaml|yml|toml|tex|csv|css|html|svelte|rs|c|cpp|h)$/i.test(name)
		);
	}

	onMount(async () => {
		try {
			const res = await fetch(`/cosmo/api?action=share_info&token=${encodeURIComponent(token)}`, {
				cache: 'no-store'
			});
			const data = (await res.json()) as any;
			if (!data.ok) {
				error = data.error || 'Share link unavailable';
				return;
			}
			shareMeta = data.share;
			targetType = data.share?.target_type === 'folder' ? 'folder' : 'file';
			file = data.file || null;
			folder = data.folder || null;
			files = data.files || [];

			if (file && file.size_bytes <= 250_000 && isTextLike(file.mime_type, file.name)) {
				const tr = await fetch(fileUrl(undefined, false));
				if (tr.ok) textPreview = await tr.text();
			}
		} catch (e: any) {
			error = e?.message || 'Failed to load shared link';
		} finally {
			loading = false;
		}
	});
</script>

<svelte:head>
	<title>{file?.name || folder?.name || 'Shared'} — cosmo</title>
</svelte:head>

<div class="share-page">
	<header class="top">
		<div class="crumb">
			<a href="/">peckhamr.com</a>
			<span>/</span>
			<a href="/cosmo">cosmo</a>
			<span>/</span>
			<span class="cur">shared</span>
		</div>
	</header>

	<main class="main">
		{#if loading}
			<div class="card center">Loading shared item…</div>
		{:else if error}
			<div class="card center err">{error}</div>
		{:else if targetType === 'file' && file}
			<div class="card">
				<div class="file-head">
					<div>
						<h1>{file.name}</h1>
						<div class="meta">
							{fmtBytes(file.size_bytes)} · {file.mime_type}
							{#if shareMeta?.expires_at}
								· expires {new Date(shareMeta.expires_at).toLocaleString()}
							{/if}
						</div>
					</div>
					<a class="dl-btn" href={fileUrl(undefined, true)} download={file.name}>Download</a>
				</div>

				<div class="preview">
					{#if file.mime_type.startsWith('image/')}
						<img src={fileUrl()} alt={file.name} />
					{:else if file.mime_type.startsWith('video/')}
						<!-- svelte-ignore a11y_media_has_caption -->
						<video src={fileUrl()} controls></video>
					{:else if file.mime_type.startsWith('audio/')}
						<audio src={fileUrl()} controls></audio>
					{:else if file.mime_type === 'application/pdf'}
						<iframe src={fileUrl()} title={file.name}></iframe>
					{:else if textPreview}
						<pre>{textPreview}</pre>
					{:else}
						<div class="no-prev">Preview unavailable for this file type. Use Download above.</div>
					{/if}
				</div>
			</div>
		{:else if targetType === 'folder' && folder}
			<div class="card">
				<div class="file-head">
					<div>
						<h1>📁 {folder.name}</h1>
						<div class="meta">{files.length} file(s) shared</div>
					</div>
				</div>
				{#if files.length === 0}
					<div class="no-prev">This shared folder is empty.</div>
				{:else}
					<div class="rows">
						{#each files as f}
							<div class="row">
								<div class="row-info">
									<strong>{f.name}</strong>
									<span class="meta">{fmtBytes(f.size_bytes)} · {f.mime_type}</span>
								</div>
								<div class="row-acts">
									<a class="sm-btn" href={fileUrl(f.id, false)} target="_blank">Open</a>
									<a class="sm-btn primary" href={fileUrl(f.id, true)} download={f.name}>Download</a>
								</div>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		{/if}
	</main>
</div>

<style>
	.share-page {
		min-height: 100vh;
		background: var(--mp-bg);
		color: var(--mp-text);
	}
	.top {
		padding: 0.75rem 1.25rem;
		border-bottom: 1px solid var(--mp-border);
		background: var(--mp-bg-elevated);
		font-family: var(--mono-font);
		font-size: 0.82rem;
	}
	.crumb {
		display: flex;
		gap: 0.4rem;
		color: var(--mp-text-muted);
	}
	.crumb a {
		color: var(--mp-text-muted);
	}
	.crumb .cur {
		color: var(--mp-accent);
		font-weight: 600;
	}
	.main {
		max-width: 960px;
		margin: 1.8rem auto;
		padding: 0 1rem;
	}
	.card {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: 8px;
		padding: 1.25rem;
	}
	.center {
		text-align: center;
		padding: 2.5rem;
		color: var(--mp-text-muted);
	}
	.err {
		color: var(--mp-red);
	}
	.file-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		flex-wrap: wrap;
		margin-bottom: 1rem;
		padding-bottom: 0.85rem;
		border-bottom: 1px solid var(--mp-border);
	}
	h1 {
		margin: 0 0 0.25rem;
		font-size: 1.15rem;
		word-break: break-word;
	}
	.meta {
		font-family: var(--mono-font);
		font-size: 0.76rem;
		color: var(--mp-text-muted);
	}
	.dl-btn {
		padding: 0.55rem 1rem;
		border-radius: 5px;
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		font-family: var(--mono-font);
		font-size: 0.82rem;
		font-weight: 600;
		text-decoration: none;
	}
	.preview {
		display: flex;
		justify-content: center;
	}
	.preview img,
	.preview video {
		max-width: 100%;
		max-height: 70vh;
		border-radius: 6px;
	}
	.preview audio {
		width: 100%;
	}
	.preview iframe {
		width: 100%;
		height: 72vh;
		border: 1px solid var(--mp-border);
		border-radius: 6px;
		background: #fff;
	}
	.preview pre {
		width: 100%;
		max-height: 70vh;
		overflow: auto;
		padding: 1rem;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		border-radius: 6px;
		font-family: var(--mono-font);
		font-size: 0.82rem;
		line-height: 1.5;
		margin: 0;
	}
	.no-prev {
		padding: 2rem;
		color: var(--mp-text-muted);
		font-size: 0.86rem;
		text-align: center;
	}
	.rows {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.65rem 0.8rem;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		border-radius: 6px;
	}
	.row-info {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		min-width: 0;
	}
	.row-info strong {
		font-size: 0.9rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.row-acts {
		display: flex;
		gap: 0.4rem;
		flex-shrink: 0;
	}
	.sm-btn {
		padding: 0.35rem 0.65rem;
		border-radius: 4px;
		border: 1px solid var(--mp-border-strong);
		color: var(--mp-text);
		font-family: var(--mono-font);
		font-size: 0.74rem;
		text-decoration: none;
	}
	.sm-btn.primary {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		border-color: var(--mp-btn-bg);
	}
</style>
