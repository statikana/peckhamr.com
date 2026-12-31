<script lang="ts">
	/** The last card: the finished file. It stays at the bottom of the screen, so Save is always at hand. */
	import { FORMATS } from '../formats.ts';
	import type { Made } from '../engine/talk.ts';
	import type { Work } from '../work.svelte.ts';
	import Icon from './Icon.svelte';
	import { byId } from '../actions/index.ts';
	import { toCosmo } from '../cosmo.ts';
	import { download } from '../save.ts';
	import Thumb from './Thumb.svelte';
	import Together from './Together.svelte';
	import { bytes, change, pixels, stem } from './words.ts';

	let { work }: { work: Work } = $props();
	const { editor, engine } = $derived(work);
	const here = $derived(editor.open === 'result');
	const back = $derived(work.owner && !!work.cosmo);
	let more = $state(false);
	const open = $derived(here && more);
	const small = $derived(engine.small.get(work.keys.at(-1) ?? ''));
	/** The last one that was made stays, dimmed, while the next is on its way. */
	const made = $derived(engine.made);
	const ready = $derived(!!made && made.key === work.keys.at(-1));
	/** A name typed here. Without one it's called like the file. */
	let named = $state('');
	let waiting = $state('');
	let said = $state('');

	const ending = (m: Made) => (m.same ? (/\.[^./]+$/.exec(work.source!.name)?.[0].slice(1) ?? m.save.to) : m.save.to);
	const nameOf = (m: Made) => `${named.trim() || stem(work.source!.name)}.${ending(m)}`;

	/** Once the file is there. It may take a moment, with a way to stop. */
	async function when(what: string, then: (m: Made) => unknown) {
		if (waiting) return;
		waiting = what;
		said = '';
		try {
			await then(await engine.file());
		} catch (err) {
			// Stopped, or put away again by the person.
			if (!['changed', 'stopped', 'AbortError'].includes((err as Error).message) && (err as Error).name !== 'AbortError') said = (err as Error).message;
		} finally {
			waiting = '';
		}
	}
	const save = () =>
		when('save', (m) => {
			download(m.blob, nameOf(m));
		});
	/** Where it went, and which result that was: another one can be saved again. */
	let sent = $state<{ key: string; folder: string } | null>(null);
	const cosmo = () =>
		when('cosmo', async (m) => {
			if (sent?.key === m.key) return;
			const steps = editor.steps.filter((s) => s.on).map((s) => byId.get(s.do)!.says(s.values));
			sent = { key: m.key, folder: (await toCosmo(m.blob, nameOf(m), work.cosmo?.folder ?? '', [work.source!.name, ...steps].join(' · '))).folder };
		});
	const share = () => when('share', (m) => navigator.share({ files: [new File([m.blob], nameOf(m), { type: m.blob.type })] }));
	/** Whether this device has a sheet to share files with. */
	const shares = typeof navigator !== 'undefined' && !!navigator.canShare?.({ files: [new File([''], 'a.png', { type: 'image/png' })] }) && matchMedia('(pointer: coarse)').matches;

	/** Only PNG can go on the clipboard. */
	async function png(m: Made): Promise<Blob> {
		if (m.blob.type === 'image/png') return m.blob;
		const image = await createImageBitmap(m.blob);
		const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
		canvas.getContext('2d')!.drawImage(image, 0, 0);
		image.close();
		const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
		if (!blob) throw new Error('This picture is too big to copy');
		return blob;
	}
	async function copy() {
		said = '';
		waiting = 'copy';
		try {
			// Safari wants to be asked at the click itself, with a promise of what's coming.
			await navigator.clipboard.write([new ClipboardItem({ 'image/png': engine.file().then(png) })]);
			said = 'Copied';
		} catch {
			said = 'This browser wouldn’t copy it';
		} finally {
			waiting = '';
		}
	}
	const smaller = $derived(made && !made.same && work.source?.file ? change(work.source.file.size, made.blob.size) : '');
</script>

<article class="result" class:here aria-label="The result">
	<div class="row">
		<button type="button" class="main" aria-expanded={open} onclick={() => (here ? (more = !more) : (editor.open = 'result'))}>
			<Thumb picture={small?.picture} old={!small} />
			<span class="words" class:old={!ready}>
				{#if engine.failed}<b>Result</b><small class="problem">{engine.failed}</small>
				{:else if made}
					<b>{made.same ? `${engine.info?.from || FORMATS[made.save.to].name}, as it came` : FORMATS[made.save.to].name}</b>
					<small>{pixels(made.w, made.h)} · {bytes(made.blob.size)}</small>
					{#if smaller}<small>{smaller}</small>{/if}
				{:else}<b>Result</b><small>{engine.problem ? 'Nothing yet' : 'One moment…'}</small>{/if}
			</span>
		</button>
		<!-- What came from Cosmo mostly goes back there. There isn't room for both. -->
		{#if back}<button type="button" class="s-icon" aria-label="To Cosmo" title="To Cosmo" disabled={!engine.info || !!waiting} onclick={cosmo}><Icon name="cosmo" /></button>
		{:else if shares}<button type="button" class="s-icon" aria-label="Share" disabled={!engine.info || !!waiting} onclick={share}><Icon name="share" /></button>{/if}
		<button type="button" class="b-btn solid save" disabled={!engine.info || !!waiting} onclick={save}><Icon name="save" size={18} />Save</button>
	</div>
	{#if waiting && engine.making}
		<div class="making">
			<progress max="1" value={engine.making.done} aria-label="Progress"></progress>
			<span class="s-note">{engine.making.what}</span>
			<button type="button" class="s-chip" onclick={() => engine.stop()}>Stop</button>
		</div>
	{/if}
	{#if ready && made?.note && !editor.steps.some((s) => s.do === 'convert')}
		<div class="s-row said"><span class="s-note">{made.note}.</span><button type="button" class="s-chip" onclick={() => (editor.add(byId.get('convert')!, { values: { to: 'png' } }), (editor.open = 'result'))}>Save as PNG</button></div>
	{:else if ready && made?.same && engine.info?.hidden.includes('the place')}
		<div class="s-row said"><span class="s-note">The file says where it was taken.</span><button type="button" class="s-chip" onclick={() => (editor.add(byId.get('strip')!), (editor.open = 'result'))}>Take that out</button></div>
	{/if}
	{#if sent && sent.key === made?.key}<p class="s-note said" role="status">It’s in Cosmo. <a href="/cosmo/#folder={encodeURIComponent(sent.folder)}">Show</a></p>{/if}
	{#if said}<p class="s-note said" role="status">{said}</p>{/if}
	{#if open && made}
		<div class="body">
			{#if made.note && ready}<p class="s-note">{made.note}.</p>{/if}
			<label class="name">
				<span class="s-label">Name</span>
				<input type="text" autocomplete="off" placeholder={stem(work.source?.name ?? '')} bind:value={named} /><span class="s-label">.{ending(made)}</span>
			</label>
			<div class="s-row">
				<button type="button" class="s-chip" disabled={!!waiting || made.save.to === 'pdf'} onclick={copy}><Icon name="copy" size={17} />Copy</button>
				{#if back && shares}<button type="button" class="s-chip" disabled={!!waiting} onclick={share}><Icon name="share" size={17} />Share</button>{/if}
				{#if work.owner && !back}<button type="button" class="s-chip" disabled={!!waiting} onclick={cosmo}><Icon name="cosmo" size={17} />To Cosmo</button>{/if}
				<span class="s-note exact">{made.blob.size.toLocaleString('en-US')} bytes</span>
			</div>
		</div>
	{/if}
	{#if work.items.length > 1}<Together {work} />{/if}
</article>

<style>
	.result { border: 1px solid var(--mp-border); border-radius: var(--r-md); background: var(--mp-bg-elevated); box-shadow: 0 -6px 24px rgba(0, 0, 0, 0.09); }
	.here { border-color: var(--mp-border-strong); }
	.row { display: flex; align-items: center; gap: 0.3rem; padding-right: 0.7rem; }
	.main { display: flex; flex: 1; align-items: center; gap: 0.7rem; min-width: 0; min-height: 66px; padding: 0.4rem 0 0.4rem 0.7rem; border: 0; background: none; text-align: left; cursor: pointer; }
	.words { display: grid; min-width: 0; transition: opacity 0.15s; }
	.old { opacity: 0.55; transition-delay: 0.2s; }
	b { font-weight: 600; font-size: 0.95rem; line-height: 1.25; }
	small { color: var(--mp-text-muted); font-size: 0.8rem; font-variant-numeric: tabular-nums; }
	.problem { color: var(--mp-orange); }
	.save { min-height: 44px; padding: 0.5rem 1.1rem; }
	.save:disabled { opacity: 0.6; cursor: default; }
	.making { display: flex; align-items: center; gap: 0.7rem; padding: 0 0.7rem 0.6rem 0.9rem; }
	progress { flex: 1; min-width: 3rem; height: 7px; accent-color: var(--hot); }
	.said { padding: 0 0.9rem 0.6rem; }
	.body { display: grid; gap: 0.6rem; padding: 0.1rem 0.9rem 0.8rem; }
	.name { display: flex; align-items: center; gap: 0.5rem; }
	.name input { flex: 1; min-width: 0; height: 44px; box-sizing: border-box; padding: 0 0.7rem; border: 0; border-radius: 12px; background: var(--mp-bg-subtle); color: inherit; font: 1rem var(--ui-font); }
	.exact { margin-left: auto; font-variant-numeric: tabular-nums; }
</style>
