<script lang="ts">
	/**
	 * Something said, seen or picked, kept at once and in Cosmo's Inbox as soon as it can be. This opens
	 * without a connection too (static/capture-sw.js keeps it), so nothing private may be in it as it's
	 * loaded: the list is asked for afterwards.
	 */
	import { onMount } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import SiteBar from '../../../lib/bloom/SiteBar.svelte';
	import ToolIcon from '../../../lib/bloom/ToolIcon.svelte';
	import Item from '../../../lib/cosmo/capture/Item.svelte';
	import Talk from '../../../lib/cosmo/capture/Talk.svelte';
	import { latest } from '../../../lib/cosmo/capture/latest.svelte';
	import { Recorder } from '../../../lib/cosmo/capture/recorder.svelte';
	import { waiting } from '../../../lib/cosmo/capture/waiting.svelte';
	import ShareSheetSteps from '../../../lib/cosmo/ShareSheetSteps.svelte';
	import { driveAction } from '../../../lib/cosmo/drive/api';
	import { bytes, count, toHash } from '../../../lib/cosmo/rig/paths';
	import { chooseFiles, choosePhotos } from '../../../lib/photo';

	let { data } = $props();
	const SIGN_IN = `/api/auth?action=login&provider=google&select=1&next=${encodeURIComponent('/cosmo/capture/')}`;

	const recorder = new Recorder(waiting.outbox, () => void waiting.send());
	/** Before the page's scripts run, a tap would go nowhere. */
	let awake = $state(false);
	let canPaste = $state(false);
	let dragging = $state(0);
	let openId = $state('');
	let dropping = $state('');
	let token = $state('');
	let linkError = $state('');

	onMount(() => {
		if (!data.authorized) return;
		awake = true;
		canPaste = matchMedia('(pointer: fine)').matches && !!navigator.clipboard?.read;
		waiting.onfiled = (c, f) => latest.add(c, f);
		const ends = [waiting.open(), latest.open()];
		void navigator.serviceWorker?.register('/capture-sw.js', { scope: '/cosmo/capture/' }).catch((err) => console.warn('[capture] it won’t open without a connection:', err));
		return () => {
			recorder.leave();
			for (const end of ends) end();
		};
	});
	beforeNavigate((nav) => {
		if (recorder.state === 'off') return;
		if (nav.type === 'leave' || !confirm('Stop recording and leave? What’s recorded is kept.')) nav.cancel();
	});

	const rows = $derived(waiting.items.filter((c) => c.state === 'ready' || c.kind !== 'recording').toReversed());
	const files = $derived(latest.files.filter((f) => !waiting.items.some((c) => c.id === f.id)));
	const signedOut = $derived(waiting.reason === 'signed-out' || latest.state === 'signed-out');
	/** Why they're still here, in one line. Nothing while they're simply on their way. */
	const why = $derived(
		waiting.offline || waiting.reason === 'offline'
			? 'There’s no connection. Sent as soon as there’s one, while this page is open.'
			: waiting.reason === 'signed-out'
				? 'Sent once you’ve signed in.'
				: waiting.reason === 'full'
					? 'Cosmo’s disk is full. Kept here until there’s room.'
					: waiting.reason === 'site'
						? `Cosmo didn’t take it: ${waiting.message}. Tried again in a while.`
						: ''
	);

	const take = async (asked: Promise<File[]>, kind: 'photo' | 'file') => void waiting.add(await asked, kind);

	function takeData(d: DataTransfer | null): boolean {
		const folders = [...(d?.items ?? [])].filter((i) => i.webkitGetAsEntry?.()?.isDirectory).length;
		// A folder is among the files too, as something that can't be read.
		const files = [...(d?.items ?? [])].filter((i) => i.kind === 'file' && !i.webkitGetAsEntry?.()?.isDirectory).flatMap((i) => i.getAsFile() ?? []);
		if (folders) waiting.notices.push('Folders don’t work here. Drop them in Cosmo itself.');
		if (files.length) void waiting.add(files, 'file');
		return !!(files.length || folders);
	}
	const ONLY_TEXT = 'There’s no picture or file in the clipboard.';
	function onpaste(e: ClipboardEvent) {
		if (takeData(e.clipboardData)) e.preventDefault();
		else waiting.notices.push(ONLY_TEXT);
	}
	async function paste() {
		try {
			const files = (await Promise.all((await navigator.clipboard.read()).map(async (item) => {
				const type = item.types.find((t) => t.startsWith('image/'));
				return type ? new File([await item.getType(type)], 'image', { type }) : null;
			}))).filter((f) => f !== null);
			if (files.length) void waiting.add(files, 'file');
			else waiting.notices.push(`${ONLY_TEXT} Copied files work with Ctrl V.`);
		} catch {
			waiting.notices.push('The browser didn’t allow it. Ctrl V works too.');
		}
	}
	async function makeLink() {
		linkError = '';
		await driveAction<{ token: string }>({ action: 'capture_link' }).then((r) => (token = r.token), (err) => (linkError = err.message));
	}
</script>

<svelte:head>
	<title>Capture</title>
	<!-- capture-sw.js only keeps a page that has this. -->
	{#if data.authorized}<meta name="capture" content="keep" />{/if}
</svelte:head>
<svelte:window
	onpaste={data.authorized ? onpaste : undefined}
	ondragenter={(e) => e.dataTransfer?.types.includes('Files') && dragging++}
	ondragleave={() => dragging && dragging--}
	ondragover={(e) => data.authorized && e.preventDefault()}
	ondrop={(e) => {
		dragging = 0;
		if (!data.authorized) return;
		e.preventDefault();
		takeData(e.dataTransfer);
	}}
/>

<SiteBar title="Capture" />

<main class:dragging={dragging > 0}>
	{#if !data.authorized}
		<p>This page is for the site owner. <a href={SIGN_IN} data-sveltekit-reload>Sign in</a></p>
	{:else}
		{#if waiting.warning}<p class="warn" role="alert">{waiting.warning}</p>{/if}
		<Talk {recorder} {awake} />
		<div class="others">
			<button type="button" disabled={!awake} onclick={() => take(choosePhotos({ many: true }), 'photo')}><ToolIcon name="photo" size={28} />Photo</button>
			<button type="button" disabled={!awake} onclick={() => take(chooseFiles(), 'file')}><ToolIcon name="file" size={28} />File</button>
			{#if canPaste}<button type="button" onclick={paste} title="Ctrl V"><ToolIcon name="paste" size={28} />Paste</button>{/if}
		</div>

		{#each waiting.notices as notice, i}
			<p class="warn" role="alert">{notice} <button type="button" class="b-btn small" onclick={() => waiting.notices.splice(i, 1)}>OK</button></p>
		{/each}
		{#if signedOut}<p class="warn" role="alert">You’re signed out. <a class="b-btn small" href={SIGN_IN} data-sveltekit-reload>Sign in</a></p>{/if}

		{#if rows.length}
			<section aria-label="Still on this device">
				<p class="count" role="status"><b>{count(rows.length, 'thing')} still on this device.</b> {why}</p>
				{#if why && waiting.reason && !signedOut && !waiting.now}<button type="button" class="b-btn small now" onclick={waiting.send}>Try now</button>{/if}
				<ul>
					{#each rows as c (c.id)}
						{@const going = waiting.now?.id === c.id ? waiting.now : null}
						<li>
							<span class="row">
								<span class="name">{c.name}</span>
								{#if dropping === c.id}
									<button type="button" class="b-btn small bad" onclick={() => ((dropping = ''), void waiting.drop(c.id))}>Delete</button>
									<button type="button" class="b-btn small" onclick={() => (dropping = '')}>Keep</button>
								{:else if c.state === 'ready'}
									<button type="button" class="b-btn small" aria-label="Remove {c.name}" onclick={() => (dropping = c.id)}>Remove…</button>
								{/if}
							</span>
							<span class="soft">
								{bytes(c.size)}{c.state === 'filling' ? ', being stored' : going ? `, sending ${Math.floor((100 * going.sent) / Math.max(1, going.size))}%` : ''}{waiting.outbox.safe(c.id) ? '' : '. Not stored, only in memory: keep this page open'}
							</span>
							{#if c.note}<span class="soft">{c.note}</span>{/if}
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		<section aria-label="In the Inbox">
			<h2>In the Inbox{#if latest.folder}<a href="/cosmo/{toHash({ at: 'drive', folder: latest.folder })}">Open in Cosmo</a>{/if}</h2>
			{#if latest.trashed}<p class="warn" role="status">In the trash: {latest.trashed.name} <button type="button" class="b-btn small" onclick={() => latest.takeBack().catch((err) => waiting.notices.push(err.message))}>Undo</button></p>{/if}
			{#if files.length}
				<ul>
					{#each files as file (file.id)}
						<li><Item {file} wait={latest.wait} open={openId === file.id} ontoggle={() => (openId = openId === file.id ? '' : file.id)} /></li>
					{/each}
				</ul>
			{/if}
			{#if latest.state === 'loading'}<p class="soft">Loading…</p>
			{:else if latest.state === 'offline'}<p class="soft">What’s in Cosmo shows here when there’s a connection.</p>
			{:else if latest.state === 'failed'}<p class="soft">The list didn’t load. <button type="button" class="b-btn small" onclick={latest.refresh}>Try again</button></p>
			{:else if !latest.state && !files.length}<p class="soft">Nothing yet. What you capture goes to the folder Inbox in Cosmo. Recordings are written out there and named after their first words, and photos are read, so search finds them.</p>{/if}
		</section>

		<details class="elsewhere">
			<summary>Without opening this page</summary>
			<p>On an iPhone, Share and then Add to Home Screen gives this page its own icon. It asks you to sign in once more there. Safari may clear what it stores for pages you haven’t opened in a week, but not for ones on the Home Screen.</p>
			<p>A Shortcut can also send a recording, or whatever you share, straight to the Inbox. It needs a link that can only add files there.</p>
			{#if token}
				<ShareSheetSteps {token} record />
				<ShareSheetSteps {token} />
			{:else}
				<button type="button" class="b-btn small" onclick={makeLink}>Get the link and the steps</button>
				{#if linkError}<p role="alert">{linkError}</p>{/if}
			{/if}
		</details>
	{/if}
</main>

<style>
	main { box-sizing: border-box; max-width: 40rem; margin: 0 auto; padding: 0.5rem max(var(--gutter), env(safe-area-inset-right)) calc(2.5rem + env(safe-area-inset-bottom)) max(var(--gutter), env(safe-area-inset-left)); display: grid; gap: 1rem; min-width: 0; }
	main > :global(*) { min-width: 0; }
	.dragging { outline: 3px dashed var(--hot); outline-offset: -3px; border-radius: var(--r-md); }
	.others { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 0.75rem; }
	.others button { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.5rem; min-height: 6.2rem; border: 0; border-radius: var(--r-lg); background: var(--card); color: var(--ink); font: 600 1.05rem var(--sans); cursor: pointer; touch-action: manipulation; }
	.others button:disabled { opacity: 0.7; }
	.others button:hover:enabled { background: var(--mp-bg-subtle); }
	p { margin: 0; line-height: 1.5; }
	h2 { display: flex; align-items: baseline; justify-content: space-between; margin: 0.6rem 0 0; font: 600 1.05rem var(--sans); }
	h2 a { padding: 0.6rem 0; font-weight: 400; font-size: 0.9rem; }
	ul { margin: 0; padding: 0; list-style: none; }
	li { border-top: 1px solid var(--line); min-width: 0; }
	li:first-child { border-top: 0; }
	.warn { display: flex; align-items: center; justify-content: space-between; gap: 0.8rem; padding: 0.75rem 0.9rem; border-radius: var(--r-sm); background: var(--t5); font-size: 0.92rem; overflow-wrap: anywhere; }
	.warn .b-btn { flex: none; }
	.b-btn.small { box-sizing: border-box; min-height: 2.75rem; }
	.count { font-size: 0.92rem; }
	.now { margin-top: 0.5rem; }
	.row { display: flex; align-items: center; gap: 0.5rem; }
	section li > .row { padding-top: 0.5rem; }
	.name { flex: 1; min-width: 0; font-weight: 600; font-size: 0.95rem; overflow-wrap: anywhere; }
	.bad { background: var(--mp-red); color: var(--on-hot); }
	.soft { color: var(--soft); font-size: 0.88rem; }
	li > .soft { display: block; padding-bottom: 0.5rem; }
	.elsewhere { display: block; padding-top: 0.6rem; border-top: 1px solid var(--line); font-size: 0.92rem; }
	.elsewhere > summary { min-height: 2.2rem; cursor: pointer; font-weight: 600; }
	.elsewhere p { margin-bottom: 0.8rem; }
</style>
