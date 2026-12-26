<script lang="ts">
	import MarkdownView from '../MarkdownView.svelte';
	import { extOf, kindOf } from './fileTypes';
	import { bytes } from './paths';

	/** What's inside a file: a picture, a player, a PDF, text, Markdown, or its first bytes. In the preview pane and, with `full`, on a page of its own. */
	let {
		name,
		src,
		size,
		at = 0,
		full = false
	}: {
		name: string;
		src: string;
		size: number;
		/** Open it here: a PDF at this page, a recording at this second. */
		at?: number;
		/** Fill the window, and read more of a long text file. */
		full?: boolean;
	} = $props();

	const kind = $derived(kindOf(name));
	const media = $derived(kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'pdf');
	const limit = $derived(full ? 4 * 1024 * 1024 : 512 * 1024);

	let broken = $state(false);
	let text = $state<string | null>(null);
	let hex = $state('');
	let error = $state('');
	/** A picture at its own size instead of fitted to the window. */
	let actual = $state(false);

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

	// A prop is a getter into the parent: an effect that reads one runs again whenever the parent's
	// state behind it is replaced, equal or not, and the drive replaces it every 12 seconds. A $derived
	// compares, and stays quiet. So the effect below reads only these, never a prop.
	const url = $derived(src);
	const length = $derived(size);
	$effect(() => {
		const from = url;
		const known = kind === 'text' || kind === 'markdown';
		const max = known ? limit : 64 * 1024;
		broken = false;
		text = null;
		hex = '';
		error = '';
		if (media) return;
		if (length === 0) {
			text = '';
			return;
		}
		const stop = new AbortController();
		(async () => {
			const res = await fetch(from, { headers: { Range: `bytes=0-${max - 1}` }, signal: stop.signal });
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
</script>

{#if broken}
	<p class="note">Your browser can't show {extOf(name) ? `.${extOf(name)}` : 'these'} files. Download it to open it.</p>
{:else if kind === 'image'}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
	<img {src} alt={name} class:full class:actual onerror={() => (broken = true)} onclick={full ? () => (actual = !actual) : undefined} title={full ? (actual ? 'Fit to the window' : 'Actual size') : undefined} />
{:else if kind === 'video'}
	<!-- svelte-ignore a11y_media_has_caption -->
	<video src={at ? `${src}#t=${at}` : src} class:full controls playsinline preload="metadata" onerror={() => (broken = true)}></video>
{:else if kind === 'audio'}
	<audio src={at ? `${src}#t=${at}` : src} class:full controls preload="metadata" onerror={() => (broken = true)}></audio>
{:else if kind === 'pdf'}
	<iframe src={at ? `${src}#page=${at}` : src} title={name} class:full></iframe>
{:else if error}
	<p class="note">{error}</p>
{:else if text === ''}
	<p class="note">This file is empty.</p>
{:else if text !== null}
	{#if size > limit}<p class="cut">The first {bytes(limit)} of {bytes(size)}.</p>{/if}
	{#if kind === 'markdown'}<MarkdownView source={text} />{:else}<pre class:full>{text}</pre>{/if}
{:else if hex}
	<p class="cut">Not a text file. Its first 512 bytes:</p>
	<pre class="hex">{hex}</pre>
{:else}
	<p class="note">Loading…</p>
{/if}

<style>
	img, video { max-width: 100%; max-height: 100%; border-radius: var(--r-sm); }
	audio { width: 100%; }
	iframe { width: 100%; height: 100%; min-height: 18rem; border: 0; border-radius: var(--r-sm); background: #fff; }
	pre { margin: 0; font: 0.76rem/1.55 var(--mono-font); color: var(--mp-text-body); white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4; }
	pre.hex { white-space: pre; overflow-x: auto; font-size: 0.68rem; }
	.note { margin: 1.5rem auto; max-width: 22rem; text-align: center; font: 0.86rem/1.5 var(--ui-font); color: var(--mp-text-muted); }
	.cut { margin: 0 0 0.7rem; font: 0.76rem var(--ui-font); color: var(--mp-text-muted); }

	img.full, video.full { max-width: 100vw; max-height: 100dvh; border-radius: 0; object-fit: contain; }
	img.full { cursor: zoom-in; }
	img.full.actual { max-width: none; max-height: none; cursor: zoom-out; }
	audio.full { width: min(40rem, calc(100vw - 2rem)); }
	iframe.full { width: 100vw; height: 100dvh; min-height: 0; border-radius: 0; }
	pre.full { font-size: 0.85rem; }
</style>
