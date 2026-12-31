<script lang="ts">
	import type { Captured, Wait } from '../../server/inbox/list';
	import { driveAction, fileUrl } from '../drive/api';
	import { bytes, toHash } from '../rig/paths';
	import { latest } from './latest.svelte';

	/** One thing in the Inbox: what it is, what became of it, and behind a tap the thing itself. */
	let { file, wait, open, ontoggle }: { file: Captured; wait: Wait; open: boolean; ontoggle: () => void } = $props();
	let note = $state('');
	let retried = $state(false);
	$effect(() => {
		if (file.state !== 'failed' && file.state !== 'left') retried = false;
	});

	const day = (ms: number) => {
		const d = new Date(ms);
		const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
		return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`;
	};
	const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
	const status = $derived.by(() => {
		const what = file.kind === 'recording' ? 'write it out' : 'read it';
		if (retried) return 'Waiting for the rig';
		if (file.state === 'empty') return file.kind === 'recording' ? 'Nothing was said in it' : 'Nothing to read on it';
		if (file.state === 'working') return `The rig is ${file.kind === 'recording' ? 'writing it out' : 'reading it'}${file.pct ? `, ${file.pct}%` : ''}`;
		if (file.state === 'waiting') {
			if (wait.why === 'game') return `Waiting for the rig to ${what}, after the game`;
			if (wait.why === 'reservation') return `Waiting for the rig to ${what}. Its GPU is reserved${wait.until ? ` until ${time(wait.until)}` : ''}`;
			return wait.why === 'away' ? `Waiting for the rig to ${what}. It isn’t taking jobs right now` : `Waiting for the rig to ${what}`;
		}
		if (file.state === 'failed') return `${file.error === 'Cancelled' ? 'Cancelled' : `That didn’t work${file.error ? `: ${file.error}` : ''}`}${file.again ? '. It’s tried again tomorrow' : ''}`;
		if (file.state === 'left') return 'Not written out, because many recordings came at once';
		return '';
	});

	async function doing(work: () => Promise<unknown>, said = '') {
		note = '';
		try {
			await work();
			note = said;
			if (said) setTimeout(() => (note = ''), 2500);
		} catch (err) {
			note = (err as Error).message;
		}
	}
	const all = async () => {
		const res = await fetch(`/cosmo/api?action=capture_words&id=${file.id}`);
		if (!res.ok) throw new Error('The words couldn’t be fetched');
		return ((await res.json()) as { words: string }).words;
	};
	/** Safari only copies within the tap, so it's given a promise of the words. */
	const copy = () => doing(() => (file.more ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': all().then((t) => new Blob([t], { type: 'text/plain' })) })]) : navigator.clipboard.writeText(file.words)), 'Copied');
	const retry = () => doing(async () => {
		await driveAction({ action: 'capture_retry', id: file.id });
		retried = true;
		await latest.refresh();
	});
</script>

<button type="button" class="head" aria-expanded={open} onclick={ontoggle}>
	<span class="name">{file.name}</span>
	<span class="meta">{day(file.created_at)}, {bytes(file.size_bytes)}</span>
	{#if status}<span class="status" class:bad={file.state === 'failed' && !retried}>{status}</span>{/if}
	{#if file.words && !(open && file.kind === 'recording')}<span class="words" class:all={open}>{file.words}{file.more ? '…' : ''}</span>{/if}
</button>
{#if open}
	<div class="thing" class:tall={file.kind === 'recording' && file.state === 'done'}>
		{#await import('../rig/FileContent.svelte')}
			<p class="meta">Loading…</p>
		{:then { default: FileContent }}
			<FileContent name={file.name} size={file.size_bytes} src={fileUrl(file)} />
		{:catch}
			{#if file.kind === 'recording' && file.words}<p class="full">{file.words}{file.more ? '…' : ''}</p>{/if}
			<p class="meta away">It can’t be shown right now. Reload the page when there’s a connection.</p>
		{/await}
	</div>
	{#if file.kind === 'picture' && file.more}
		<details><summary>All that was read on it</summary>{#await all() then words}<p class="full">{words}</p>{:catch err}<p class="full">{err.message}</p>{/await}</details>
	{/if}
{/if}
{#if open || file.state === 'failed' || file.state === 'left'}
	<div class="acts">
		{#if (file.state === 'failed' || file.state === 'left') && !retried}<button type="button" class="b-btn small" onclick={retry}>{file.state === 'left' ? 'Write it out' : 'Try again'}</button>{/if}
		{#if open}
			{#if file.words}<button type="button" class="b-btn small" onclick={copy}>Copy the words</button>{/if}
			<a class="b-btn small" href="/cosmo/{toHash({ at: 'file', id: file.id })}">Open in Cosmo</a>
			<button type="button" class="b-btn small" onclick={() => doing(() => latest.trash(file))}>Move to the trash</button>
		{/if}
	</div>
{/if}
{#if note}<p class="meta" role="status">{note}</p>{/if}

<style>
	.head { display: grid; gap: 0.2rem; width: 100%; min-height: 2.75rem; padding: 0.8rem 0; border: 0; background: none; color: var(--body); text-align: left; font: 0.95rem/1.45 var(--sans); cursor: pointer; }
	.name { color: var(--ink); font-weight: 600; overflow-wrap: anywhere; }
	.meta, .status { margin: 0; color: var(--soft); font-size: 0.84rem; overflow-wrap: anywhere; }
	.status { color: var(--mp-cyan); }
	.status.bad { color: var(--mp-red); }
	.words { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; overflow-wrap: anywhere; white-space: pre-line; }
	.words.all { display: block; }
	.thing { padding-bottom: 0.8rem; }
	.thing.tall:not(:has(> .away)) { height: min(26rem, 60vh); }
	.thing :global(img) { display: block; max-height: 70vh; }
	details { padding-bottom: 0.8rem; font-size: 0.9rem; }
	summary { min-height: 1.8rem; cursor: pointer; }
	.full { margin: 0.4rem 0; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.5; }
	.acts { display: flex; flex-wrap: wrap; gap: 0.5rem; padding-bottom: 0.9rem; }
	.acts .b-btn { box-sizing: border-box; min-height: 2.75rem; }
</style>
