<script lang="ts">
	/** The last card: the finished file. A sound is made by itself, a video when it's asked for. */
	import { toCosmo } from '../../cosmo.ts';
	import { download } from '../../save.ts';
	import Icon from '../../ui/Icon.svelte';
	import { shares } from '../../ui/output.svelte.ts';
	import { bytes, change, pixels, stem } from '../../ui/words.ts';
	import { mediaById } from '../actions.ts';
	import { MEDIA_FORMATS } from '../formats.ts';
	import type { Made } from '../make.ts';
	import { clock } from '../time.ts';
	import type { Together } from '../together.svelte.ts';
	import { QUICK, type MediaWork } from '../work.svelte.ts';
	import Doing from './Doing.svelte';
	import { long } from './long.ts';

	let { work, together }: { work: MediaWork; together: Together } = $props();
	const { editor, planned, made, item, going } = $derived(work);
	const here = $derived(editor.open === 'result');
	const back = $derived(work.owner && !!work.cosmo);
	let more = $state(false);
	const open = $derived(here && more);
	let named = $state('');
	let said = $state('');
	let sending = $state('');
	let sent = $state<{ url: string; folder: string } | null>(null);

	const kind = (to: string) => (to === 'png' ? 'PNG' : to === 'jpg' ? 'JPEG' : (MEDIA_FORMATS[to as keyof typeof MEDIA_FORMATS]?.name ?? to));
	/** What's there to be saved. One from before the last change still can be. */
	const has = $derived(planned?.same || (!!made && (work.current || !made.same)));
	const old = $derived(!!made && !made.same && !work.current);
	/** What it'll be. */
	const will = $derived(planned && [planned.duration && clock(planned.duration), planned.video && pixels(planned.w, planned.h)].filter(Boolean).join(' · '));
	const nameOf = (m: Made) => `${named.trim() || stem(item!.name)}.${m.same ? (/\.([^.]+)$/.exec(item!.name)?.[1] ?? m.to) : m.to}`;
	const done = $derived(work.where === 'rig' ? 'On the rig' : 'In this browser');
	const why = $derived(work.owner && work.forRig?.why && planned?.video && !planned.same ? `Not on the rig: ${work.forRig.why[0].toLowerCase()}${work.forRig.why.slice(1)}.` : '');

	async function when(what: string, then: (m: Made) => unknown) {
		if (sending) return;
		said = '';
		sending = what;
		try {
			if (!work.current && (planned?.same || work.byItself)) await work.make();
			if (work.made) await then(work.made);
		} catch (err) {
			if ((err as Error).name !== 'AbortError') said = (err as Error).message;
		} finally {
			sending = '';
		}
	}
	const save = () =>
		when('save', async (m) => {
			if (m.by === 'here') return download(await m.blob(), nameOf(m));
			// What the rig made comes as a download of its own, however large it is.
			Object.assign(document.createElement('a'), { href: m.url, download: nameOf(m) }).click();
		});
	const cosmo = () =>
		when('cosmo', async (m) => {
			if (sent?.url === m.url) return;
			const steps = editor.steps.filter((s) => s.on).map((s) => mediaById.get(s.do)!.says(s.values));
			sent = { url: m.url, ...(await toCosmo(await m.blob(), nameOf(m), work.cosmo?.folder ?? '', [item!.name, ...steps].join(' · '))) };
		});
	const share = () => when('share', async (m) => navigator.share({ files: [new File([await m.blob()], nameOf(m), { type: (await m.blob()).type })] }));
	/** A sound and a single picture come by themselves, so there's nothing to press for them. */
	const waits = $derived(!planned?.same && !work.byItself && !work.current);
	const notes = $derived([...new Set([...(planned?.notes ?? []), ...(work.current ? made!.notes : [])])]);
</script>

<article class="result" class:here aria-label="The result">
	<div class="row">
		<button type="button" class="main" aria-expanded={open} onclick={() => (here ? (more = !more) : (editor.open = 'result'))}>
			<span class="words">
				{#if item?.problem || !planned}<b>Result</b><small>{item?.problem ? 'Nothing yet' : 'One moment…'}</small>
				{:else}
					<b>{planned.same ? `${kind(planned.to)}, as it came` : kind(planned.to)}</b>
					<small>{will}{work.current && made ? ` · ${bytes(made.size)}` : ''}</small>
					{#if work.failed}<small class="problem">{work.failed}</small>
					{:else if work.current && made && !made.same && change(item!.size, made.size)}<small>{change(item!.size, made.size)}</small>
					{:else if old && !work.byItself}<small>What’s made is from before the last change</small>{/if}
				{/if}
			</span>
		</button>
		{#if has}
			{#if back}<button type="button" class="s-icon" aria-label="To Cosmo" title="To Cosmo" disabled={!!sending} onclick={cosmo}><Icon name="cosmo" /></button>
			{:else if shares}<button type="button" class="s-icon" aria-label="Share" disabled={!!sending} onclick={share}><Icon name="share" /></button>{/if}
		{/if}
		{#if waits}<button type="button" class="b-btn solid save" disabled={!planned || planned.waits || !!going || !!work.tooMuch} onclick={work.make}>Make it</button>
		{:else}<button type="button" class="b-btn solid save" disabled={!planned || planned.waits || !!sending || !!item?.problem || (!has && !work.byItself)} onclick={save}><Icon name="save" size={18} />Save</button>{/if}
	</div>
	{#if going && (waits || going.kind === 'quick' || sending || (going.left > 2 && !work.current))}<div class="said"><Doing {going} stop={work.stop} /></div>
	{:else if work.tooMuch}<p class="s-problem said">{work.tooMuch}.</p>
	{:else if waits && planned}
		<div class="said s-row">
			{#if work.where === 'here' || work.quick}<button type="button" class="s-chip" onclick={work.lookQuickly} disabled={planned.waits}>First {QUICK} seconds</button>{/if}
			<span class="s-note">{done}{work.guess ? `, ${long(work.guess)}` : work.where === 'rig' ? '' : planned.video === 'copy' ? ', quickly: the picture is copied as it is' : '. The first seconds show how long it takes'}. {why}</span>
			{#if old}<button type="button" class="s-chip" onclick={save}>Save the one from before</button>{/if}
		</div>
	{/if}
	{#if sent && sent.url === made?.url}<p class="s-note said" role="status">It’s in Cosmo. <a href="/cosmo/#folder={encodeURIComponent(sent.folder)}">Show</a></p>{/if}
	{#if said}<p class="s-note said" role="status">{said}</p>{/if}
	{#if open && planned}
		<div class="body">
			{#each notes as note (note)}<p class="s-note">{note}.</p>{/each}
			<label class="name"><span class="s-label">Name</span><input type="text" autocomplete="off" placeholder={stem(item?.name ?? '')} bind:value={named} /><span class="s-label">.{planned.to}</span></label>
			{#if work.forRig && !work.forRig.why && planned.video && !planned.same}
				<div class="s-row" role="radiogroup" aria-label="Where it’s made">
					{#each [['rig', 'On the rig'], ['here', 'In this browser']] as const as [where, label] (where)}<button type="button" class="s-chip" role="radio" aria-checked={work.prefers === where} onclick={() => work.prefer(where)}>{label}</button>{/each}
				</div>
			{/if}
			<div class="s-row">
				{#if has && back && shares}<button type="button" class="s-chip" disabled={!!sending} onclick={share}><Icon name="share" size={17} />Share</button>{/if}
				{#if has && work.owner && !back}<button type="button" class="s-chip" disabled={!!sending} onclick={cosmo}><Icon name="cosmo" size={17} />To Cosmo</button>{/if}
				{#if work.current && made}<span class="s-note exact">{made.size.toLocaleString('en-US')} bytes</span>{/if}
			</div>
		</div>
	{/if}
	{#if work.items.length > 1}
		<div class="together">
			{#if together.going}<Doing going={together.going} stop={together.stop} />
			{:else}
				<span class="s-label">All {work.items.length}:</span>
				<button type="button" class="s-chip" onclick={() => together.run('zip')}>ZIP</button>
				<button type="button" class="s-chip" onclick={() => together.run('join')}>One after the other</button>
				{#if work.owner}<button type="button" class="s-chip" onclick={() => together.run('cosmo')}>To Cosmo</button>{/if}
			{/if}
		</div>
		{#if together.said}<p class="s-note said" role="status">{together.said}{#if together.folder}. <a href="/cosmo/#folder={encodeURIComponent(together.folder)}">Show</a>{/if}</p>{/if}
	{/if}
</article>

<style>
	.result { border: 1px solid var(--mp-border); border-radius: var(--r-md); background: var(--mp-bg-elevated); box-shadow: 0 -6px 24px rgba(0, 0, 0, 0.09); }
	.here { border-color: var(--mp-border-strong); }
	.row { display: flex; align-items: center; gap: 0.3rem; padding-right: 0.7rem; }
	.main { display: flex; flex: 1; align-items: center; min-width: 0; min-height: 66px; padding: 0.4rem 0 0.4rem 0.9rem; border: 0; background: none; text-align: left; cursor: pointer; }
	.words { display: grid; min-width: 0; }
	b { font-weight: 600; font-size: 0.95rem; line-height: 1.25; }
	small { color: var(--mp-text-muted); font-size: 0.8rem; font-variant-numeric: tabular-nums; }
	.problem { color: var(--mp-orange); }
	.save { min-height: 44px; padding: 0.5rem 1.1rem; }
	.save:disabled { opacity: 0.6; cursor: default; }
	.said { padding: 0 0.9rem 0.6rem; }
	.said .s-note { flex: 1; min-width: 12rem; }
	.body { display: grid; gap: 0.6rem; padding: 0.1rem 0.9rem 0.8rem; }
	.name { display: flex; align-items: center; gap: 0.5rem; }
	.name input { flex: 1; min-width: 0; height: 44px; box-sizing: border-box; padding: 0 0.7rem; border: 0; border-radius: 12px; background: var(--mp-bg-subtle); color: inherit; font: 1rem var(--ui-font); }
	.exact { margin-left: auto; font-variant-numeric: tabular-nums; }
	.together { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; padding: 0.5rem 0.8rem; border-top: 1px solid var(--mp-border); }
	.together > :global(.doing) { flex: 1; }
</style>
