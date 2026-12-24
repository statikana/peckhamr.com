<script lang="ts">
	/** The text that was read or heard, and the finished files. */
	import { stem } from './convertHere';
	import { bytes, type Studio } from './studio.svelte';

	let { s }: { s: Studio } = $props();
	const name = $derived(stem(s.file?.name ?? '') || 'transcript');
	/** By its content, so new text doesn't count as saved because the last one was. */
	const wordsKey = $derived(`text:${s.words.text.length}:${s.words.text.slice(0, 48)}`);

	function download(url: string, as: string) {
		const a = document.createElement('a');
		a.href = url;
		a.download = as;
		a.click();
	}
	function downloadText(text: string, as: string) {
		const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
		download(url, as);
		setTimeout(() => URL.revokeObjectURL(url), 2000);
	}
	// A moment apart, or browsers drop some.
	const downloadAll = () => s.made.forEach((m, i) => setTimeout(() => download(m.url, m.name), i * 140));
</script>

{#snippet toCosmo(key: string, title: string, save: () => void)}
	{#if s.owner}
		{#if typeof s.saved[key] === 'string'}
			<a class="btn-xs accent-link" href="/cosmo/{s.saved[key] ? `#folder=${s.saved[key]}` : ''}">in cosmo ↗</a>
		{:else}
			<button type="button" class="btn-xs" disabled={key in s.saved} onclick={save} {title}>{key in s.saved ? 'saving…' : '→ cosmo'}</button>
		{/if}
	{/if}
{/snippet}

{#if s.words.text}
	<section class="panel">
		<div class="panel-head">
			<span>transcription output</span>
			<div class="row">
				<button type="button" class="btn-xs" onclick={() => navigator.clipboard.writeText(s.words.text)}>copy</button>
				<button type="button" class="btn-xs" onclick={() => downloadText(s.words.text, 'transcript.txt')}>.txt</button>
				{#if s.words.srt}<button type="button" class="btn-xs" onclick={() => downloadText(s.words.srt, 'subtitles.srt')}>.srt</button>{/if}
				{#if s.words.vtt}<button type="button" class="btn-xs" onclick={() => downloadText(s.words.vtt, 'subtitles.vtt')}>.vtt</button>{/if}
				{@render toCosmo(wordsKey, 'Save the text to Cosmo', () => s.save(wordsKey, async () => new Blob([s.words.text], { type: 'text/plain' }), `${name}.txt`, `Text from ${s.file?.name ?? 'a recording'}`))}
			</div>
		</div>
		<textarea readonly value={s.words.text}></textarea>
	</section>
{/if}

<section class="panel">
	<div class="panel-head">
		<span>outputs ({s.made.length})</span>
		{#if s.made.length}
			<div class="row">
				{#if s.made.length > 1}<button type="button" class="btn-xs accent-link" onclick={downloadAll}>save all ({s.made.length})</button>{/if}
				<button type="button" class="btn-link" onclick={() => (s.made = [])}>clear</button>
			</div>
		{/if}
	</div>
	{#each s.made as m (m.id)}
		<div class="trow">
			<a class="fname" href={m.url} download={m.name} target="_blank">{m.name}</a>
			<span class="tag">{m.kind}</span>
			{#if m.size}<span class="tag">{m.size}</span>{/if}
			<span class="path">{bytes(m.bytesBefore)} → {bytes(m.bytes)}{#if m.bytesBefore && m.bytes}{' '}({Math.round((m.bytes / m.bytesBefore - 1) * 100)}%){/if}</span>
			<span class="meta">{m.by}{m.seconds ? ` · ${m.seconds}s` : ''}</span>
			<a class="btn-xs accent-link" href={m.url} download={m.name} target="_blank">save</a>
			{@render toCosmo(m.id, s.cosmo ? `Save next to ${s.cosmo.file.name} in Cosmo` : 'Save to the Studio folder in Cosmo', () => s.save(m.id, async () => (await fetch(m.url)).blob(), m.name, `Made in Studio from ${m.from}`))}
		</div>
	{:else}
		<div class="empty">no converted files yet</div>
	{/each}
</section>

<style>
	textarea { min-height: 110px; width: 100%; box-sizing: border-box; padding: 0.3rem 0.5rem; border: 1px solid var(--mp-border); border-radius: var(--r-sm); background: var(--mp-bg); color: var(--mp-text); font: 0.78rem var(--mono-font); resize: vertical; }
	textarea:focus { outline: none; border-color: var(--mp-cyan); }
	.trow { display: flex; flex-wrap: wrap; align-items: center; gap: 0.55rem; padding: 0.38rem 0; border-top: 1px solid var(--mp-border); }
	.fname { color: var(--mp-text); font-weight: 500; text-decoration: none; overflow-wrap: anywhere; }
	.fname:hover { color: var(--mp-cyan); }
	.tag { padding: 0.05rem 0.38rem; border-radius: 6px; background: var(--mp-bg-subtle); color: var(--mp-text-muted); font-size: 0.7rem; }
	.path { color: var(--mp-green); font-size: 0.74rem; }
	.meta { margin-left: auto; color: var(--mp-text-muted); font-size: 0.73rem; }
	.empty { color: var(--mp-text-faint); font-size: 0.78rem; }
</style>
