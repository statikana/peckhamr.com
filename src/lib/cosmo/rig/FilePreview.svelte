<script lang="ts">
	import MarkdownView from '../MarkdownView.svelte';
	import FileIcon from './FileIcon.svelte';
	import { extOf, kindOf } from './fileTypes';
	import { apiUrl, bytes, LOCKED, nameOf, parentOf, type RigEntry } from './paths';

	let {
		path,
		entry,
		onclose,
		oncopy,
		onstep
	}: { path: string; entry: RigEntry; onclose: () => void; oncopy: () => void; onstep: (by: 1 | -1) => void } = $props();

	const TEXT_LIMIT = 512 * 1024;
	const kind = $derived(kindOf(entry.name));
	const src = $derived(apiUrl('file', { v: String(entry.mtime) }, [path]));
	const media = $derived(kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'pdf');

	let broken = $state(false);
	let text = $state<string | null>(null);
	let hex = $state('');
	let error = $state('');
	let copied = $state(false);

	/** Rows of 16 bytes, for files that aren't text. */
	function hexDump(b: Uint8Array): string {
		const out = [];
		for (let i = 0; i < b.length; i += 16) {
			const row = [...b.subarray(i, i + 16)];
			out.push(
				`${i.toString(16).padStart(6, '0')}  ${row.map((x) => x.toString(16).padStart(2, '0')).join(' ').padEnd(47)}  ${row.map((x) => (x > 31 && x < 127 ? String.fromCharCode(x) : '.')).join('')}`
			);
		}
		return out.join('\n');
	}

	$effect(() => {
		const url = src;
		const known = kind === 'text' || kind === 'markdown';
		broken = false;
		text = null;
		hex = '';
		error = '';
		if (media || entry.locked || entry.type === 'other') return;
		if (entry.size === 0) {
			text = '';
			return;
		}
		const stop = new AbortController();
		(async () => {
			const res = await fetch(url, { headers: { Range: `bytes=0-${(known ? TEXT_LIMIT : 64 * 1024) - 1}` }, signal: stop.signal });
			if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || 'Could not open this file');
			const buf = new Uint8Array(await res.arrayBuffer());
			const utf16 = buf[0] === 0xff && buf[1] === 0xfe;
			if (!utf16 && buf.subarray(0, 8192).includes(0)) hex = hexDump(buf.subarray(0, 512));
			else text = new TextDecoder(utf16 ? 'utf-16le' : 'utf-8').decode(buf);
		})().catch((err) => {
			if (!stop.signal.aborted) error = err.message;
		});
		return () => stop.abort();
	});

	async function copyPath() {
		await navigator.clipboard.writeText(path).catch(() => {});
		copied = true;
		setTimeout(() => (copied = false), 1500);
	}
</script>

<section class="preview" aria-label="Preview of {entry.name}">
	<header>
		<FileIcon {entry} />
		<h2 title={entry.name}>{entry.name}</h2>
		<button type="button" class="ic" onclick={() => onstep(-1)} aria-label="Previous file" title="Previous (↑)">‹</button>
		<button type="button" class="ic" onclick={() => onstep(1)} aria-label="Next file" title="Next (↓)">›</button>
		<button type="button" class="ic" onclick={onclose} aria-label="Close preview" title="Close (Esc)">✕</button>
	</header>

	<div class="body" class:center={media || !!entry.locked}>
		{#if entry.locked}
			<p class="note">{LOCKED[entry.locked]}.</p>
		{:else if entry.type === 'other'}
			<p class="note">This is a device, pipe or socket, not a regular file.</p>
		{:else if broken}
			<p class="note">Your browser can't show {extOf(entry.name) ? `.${extOf(entry.name)}` : 'these'} files. Download it to open it.</p>
		{:else if kind === 'image'}
			<img {src} alt={entry.name} onerror={() => (broken = true)} />
		{:else if kind === 'video'}
			<!-- svelte-ignore a11y_media_has_caption -->
			<video {src} controls playsinline preload="metadata" onerror={() => (broken = true)}></video>
		{:else if kind === 'audio'}
			<audio {src} controls preload="metadata" onerror={() => (broken = true)}></audio>
		{:else if kind === 'pdf'}
			<iframe {src} title={entry.name}></iframe>
		{:else if error}
			<p class="note">{error}</p>
		{:else if text === ''}
			<p class="note">This file is empty.</p>
		{:else if text !== null}
			{#if entry.size > TEXT_LIMIT}<p class="cut">The first {bytes(TEXT_LIMIT)} of {bytes(entry.size)}.</p>{/if}
			{#if kind === 'markdown'}<MarkdownView source={text} />{:else}<pre>{text}</pre>{/if}
		{:else if hex}
			<p class="cut">Not a text file. Its first 512 bytes:</p>
			<pre class="hex">{hex}</pre>
		{:else}
			<p class="note">Loading…</p>
		{/if}
	</div>

	<footer>
		<dl>
			<dt>Where</dt>
			<dd><button type="button" class="path" onclick={copyPath} title="Copy the full path">{copied ? 'Copied' : parentOf(path)}</button></dd>
			<dt>Size</dt>
			<dd title="{entry.size.toLocaleString()} bytes">{bytes(entry.size)}</dd>
			<dt>Changed</dt>
			<dd>{entry.mtime ? new Date(entry.mtime).toLocaleString() : 'Unknown'}</dd>
			{#if entry.target}<dt>Link to</dt><dd class="wrap">{entry.target}</dd>{/if}
		</dl>
		{#if !entry.locked && entry.type !== 'other'}
			<div class="acts">
				<a class="btn main" href={apiUrl('file', { download: '1' }, [path])} download={nameOf(path)}>Download</a>
				<button type="button" class="btn" onclick={oncopy}>Copy to Cosmo</button>
			</div>
		{/if}
	</footer>
</section>

<style>
	.preview { display: flex; flex-direction: column; min-height: 0; height: 100%; background: var(--mp-bg-elevated); }
	header { display: flex; align-items: center; gap: 0.5rem; padding: 0.65rem 0.5rem 0.65rem 0.9rem; border-bottom: 1px solid var(--mp-border); }
	h2 { flex: 1; min-width: 0; margin: 0; font: 600 0.9rem var(--ui-font); color: var(--mp-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.ic { flex: none; width: 2rem; height: 2rem; border: 0; border-radius: 8px; background: none; color: var(--mp-text-muted); font: 1.05rem var(--ui-font); cursor: pointer; }
	.ic:hover { background: var(--mp-bg-subtle); color: var(--mp-text); }
	.body { flex: 1; min-height: 0; overflow: auto; padding: 0.9rem; }
	.body.center { display: grid; place-items: center; }
	img, video { max-width: 100%; max-height: 100%; border-radius: var(--r-sm); }
	audio { width: 100%; }
	iframe { width: 100%; height: 100%; min-height: 18rem; border: 0; border-radius: var(--r-sm); background: #fff; }
	pre { margin: 0; font: 0.76rem/1.55 var(--mono-font); color: var(--mp-text-body); white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4; }
	pre.hex { white-space: pre; overflow-x: auto; font-size: 0.68rem; }
	.note { margin: 1.5rem auto; max-width: 22rem; text-align: center; font: 0.86rem/1.5 var(--ui-font); color: var(--mp-text-muted); }
	.cut { margin: 0 0 0.7rem; font: 0.76rem var(--ui-font); color: var(--mp-text-muted); }
	footer { border-top: 1px solid var(--mp-border); padding: 0.75rem 0.9rem calc(0.75rem + env(safe-area-inset-bottom)); }
	dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0.25rem 0.9rem; margin: 0 0 0.75rem; font: 0.78rem var(--ui-font); }
	dt { color: var(--mp-text-muted); }
	dd { margin: 0; color: var(--mp-text-body); min-width: 0; }
	.wrap { overflow-wrap: anywhere; }
	.path { max-width: 100%; border: 0; padding: 0; background: none; font: inherit; color: var(--mp-accent); cursor: pointer; text-align: left; overflow-wrap: anywhere; }
	.acts { display: flex; gap: 0.5rem; }
	.btn { flex: 1; text-align: center; padding: 0.6rem 0.8rem; border-radius: var(--r-sm); border: 1px solid var(--mp-border-strong); background: none; color: var(--mp-text); font: 600 0.82rem var(--ui-font); text-decoration: none; cursor: pointer; }
	.btn:hover { border-color: var(--mp-accent); }
	.btn.main { background: var(--mp-btn-bg); color: var(--mp-btn-fg); border-color: var(--mp-btn-bg); }
</style>
