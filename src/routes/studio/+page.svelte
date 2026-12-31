<script lang="ts">
	/** Studio: pictures and PDFs as a stack of actions (lib/studio/stack), video and sound (lib/studio/Media.svelte), and the way in. */
	import { onMount } from 'svelte';
	import { afterNavigate, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import SiteBar from '../../lib/bloom/SiteBar.svelte';
	import ApiHelp from '../../lib/studio/ApiHelp.svelte';
	import Media from '../../lib/studio/Media.svelte';
	import MicButton from '../../lib/studio/MicButton.svelte';
	import { choosePhotos } from '../../lib/photo';
	import { kindOf, Studio } from '../../lib/studio/studio.svelte';
	import { byId } from '../../lib/studio/stack/actions/index';
	import { fromCosmo } from '../../lib/studio/stack/cosmo';
	import { fromHash, toHash } from '../../lib/studio/stack/kept.svelte';
	import Markup from '../../lib/studio/stack/Markup.svelte';
	import Pictures from '../../lib/studio/stack/Pictures.svelte';
	import { newStep, type Step } from '../../lib/studio/stack/stack';
	import { Work } from '../../lib/studio/stack/work.svelte';

	const s = new Studio();
	const work = new Work();
	let input = $state<HTMLInputElement>();
	let dragging = $state(false);
	let said = $state('');
	/** Steps that came with the address, waiting for a picture. */
	let steps = $state.raw<Step[]>([]);
	/** Only marking up, for a screenshot or from a picture in Cosmo. */
	let marking = $state(false);

	/** Pictures and PDFs get a stack. What's left goes to video and sound. */
	async function load(list: Iterable<File> | null | undefined, cosmo: { id: string; folder: string } | null = null) {
		const files = [...(list ?? [])];
		if (!files.length) return;
		const pictures = files.filter((f) => kindOf(f) === 'photo');
		said = '';
		try {
			if (pictures.length) {
				if (marking && !steps.some((it) => it.do === 'markup')) steps = [...steps, newStep(byId.get('markup')!)];
				await work.load(pictures, steps, cosmo);
				steps = [];
				if (pictures.length < files.length) said = 'Only the pictures were opened. Video and sound go by themselves';
			} else {
				work.source = null;
				s.load(files);
				if (cosmo) s.cosmo = { ...cosmo, file: files[0] };
			}
		} catch (err) {
			said = (err as Error).message;
		}
	}

	/** From the camera or the pictures. */
	const choose = () => void choosePhotos().then((files) => load(files));

	// The launcher leads here from Studio itself too, with something open or not.
	afterNavigate(({ to }) => {
		marking = to?.url.searchParams.get('do') === 'markup';
		if (marking && work.source && !work.editor.steps.some((it) => it.do === 'markup')) void work.add(byId.get('markup')!);
	});
	onMount(() => {
		const { searchParams, hash } = page.url;
		steps = fromHash(hash) ?? [];
		const id = searchParams.get('cosmo');
		const first = byId.get(searchParams.get('do') ?? '');
		const add = () => first && work.source && !work.editor.steps.some((it) => it.do === first.id) && void work.add(first);
		if (id) {
			said = 'Opening it from Cosmo…';
			fromCosmo(id).then((file) => load([file], { id, folder: searchParams.get('folder') ?? '' })).then(add, (err: Error) => (said = err.message));
		}
		let timer: ReturnType<typeof setInterval> | undefined;
		void s.start().then(() => {
			if (!s.owner) return;
			void s.checkRig();
			timer = setInterval(() => s.checkRig(), 10_000);
		});
		return () => clearInterval(timer);
	});
	$effect(() => void Object.assign(work, { owner: s.owner, rig: s.rig }));

	// The address keeps the stack of a file from Cosmo, so a reload brings both back.
	$effect(() => {
		if (!work.source || !work.cosmo) return;
		const to = work.editor.steps.length ? toHash(work.editor.steps) : location.pathname + location.search;
		const timer = setTimeout(() => to !== location.hash && replaceState(to, {}), 400);
		return () => clearTimeout(timer);
	});
	/** The whole stack, with what's drawn open in it. The address says so too, or a reload would come back here. */
	function everything() {
		marking = false;
		const to = new URL(location.href);
		to.searchParams.delete('do');
		replaceState(to, {});
	}
	function hash() {
		const now = fromHash(location.hash);
		if (now && work.source) work.editor.replace(now);
		else if (now) steps = now;
	}
</script>

<svelte:head><title>studio</title></svelte:head>
<svelte:window
	onhashchange={hash}
	onpaste={(e) => !(e.target as HTMLElement).closest('input, textarea') && load(e.clipboardData?.files)}
	ondragover={(e) => (e.preventDefault(), (dragging = true))}
	ondragleave={(e) => !e.relatedTarget && (dragging = false)}
	ondrop={(e) => (e.preventDefault(), (dragging = false), load(e.dataTransfer?.files))}
/>

<SiteBar title="Studio" flush={!!work.source}>
	{#if said || (!work.source && s.message)}<span class="msg" role="status">{said || s.message}</span>{/if}
</SiteBar>

<input
	type="file"
	multiple
	hidden
	accept="image/*,video/*,audio/*,application/pdf,.pdf,.heic,.heif,.mkv,.flac,.opus,.webm"
	bind:this={input}
	onchange={(e) => {
		void load(e.currentTarget.files);
		e.currentTarget.value = ''; // so the same file can be chosen again
	}}
/>

{#if work.source && marking}
	<Markup {work} onother={choose} onall={everything} />
{:else if work.source}
	<Pictures {work} onother={() => input?.click()} />
{:else if s.file}
	<Media {s} onother={() => input?.click()} />
{:else if marking}
	<div class="start">
		<button type="button" class="drop" class:over={dragging} onclick={choose}>
			<b>Paste a screenshot to mark it up</b>
			<span>Ctrl V. Or tap here to take a photo or choose a picture.</span>
		</button>
		<p>Arrows, boxes, text and numbers, or cover what nobody should see. It all happens in this browser: nothing is uploaded.</p>
	</div>
{:else}
	<div class="start">
		<button type="button" class="drop" class:over={dragging} onclick={() => input?.click()}>
			<b>Open a picture, PDF, video or sound</b>
			<span>Several pictures at once is fine. Dropping and pasting work too.</span>
		</button>
		{#if steps.length}
			<p>The link you came by does this to it: {steps.map((it) => byId.get(it.do)!.says(it.values)).join(', ')}.</p>
		{/if}
		<p>Pictures and PDFs are changed step by step, and any step can be changed or taken out later. It all happens in this browser: nothing is uploaded.</p>
		<div class="row"><MicButton onfile={(f) => load([f])} onerror={(m) => (said = m)} />{#if s.owner}<ApiHelp />{/if}</div>
	</div>
{/if}

<style>
	.msg { color: var(--mp-text-muted); font-size: 0.85rem; }
	.start { display: grid; gap: 1rem; max-width: 40rem; margin: 1.5rem auto 3rem; padding: 0 1rem; color: var(--body); font: 0.95rem/1.5 var(--ui-font); }
	.start p { margin: 0; }
	.drop { display: grid; gap: 0.3rem; place-content: center; min-height: min(20rem, 45svh); padding: 1.5rem; border: 2px dashed var(--mp-border-strong); border-radius: var(--r-lg); background: var(--card); color: var(--body); font: inherit; cursor: pointer; }
	.drop b { color: var(--ink); font-weight: 600; font-size: 1.1rem; }
	.drop:hover, .drop.over { border-color: var(--hot); }
	.row { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 0.6rem; }
</style>
