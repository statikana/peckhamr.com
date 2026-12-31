<script lang="ts">
	/** The words in the picture, read in this browser, or for Ryan on the rig: that one knows formulas and handwriting. */
	import { runBrowserPhotoOcr } from '../../browserEngine.ts';
	import { cancelOnRig, convertOnRig } from '../../rigConvert.ts';
	import { toCosmo } from '../cosmo.ts';
	import { download } from '../save.ts';
	import type { Part } from './parts.ts';
	import { stem } from './words.ts';

	let { part }: { part: Part } = $props();
	const { work } = $derived(part);
	let hint = $state('');
	let doing = $state('');
	let said = $state('');
	let job = '';
	let stopped = false;
	/** By the picture they were read from. Another one shows its own. */
	let read = $state<Record<string, string>>({});
	const at = $derived(work.editor.at);
	const key = (id: string) => `${id} ${JSON.stringify(work.editor.steps.slice(0, at))}`;
	const now = $derived(read[key(work.source!.id)]);
	const text = $derived(work.items.map((i) => read[key(i.id)] !== undefined && (work.items.length > 1 ? `${i.name}\n\n${read[key(i.id)]}` : read[key(i.id)])).filter((t) => t !== false).join('\n\n\n'));

	async function go(items: typeof work.items, rig: boolean) {
		stopped = false;
		said = '';
		try {
			for (const [i, item] of items.entries()) {
				const which = items.length > 1 ? `${i + 1} of ${items.length}: ` : '';
				doing = `${which}getting it ready`;
				const { blob } = await work.upTo(item, at);
				if (stopped) break;
				const say = (n: number, what: string) => void (doing = `${which}${what}${n > 0 && n < 100 ? ` ${Math.round(n)}%` : ''}`);
				const words = rig
					? (await convertOnRig({ file: new File([blob], `${stem(item.name)}.png`, { type: 'image/png' }), kind: 'photo', settings: { media_type: 'photo', format: 'png', transcribe: true, transcribe_hint: hint }, cosmoId: '', say, onid: (id) => (job = id) })).text
					: await runBrowserPhotoOcr(blob, say);
				if (stopped) break;
				read[key(item.id)] = words ?? '';
			}
		} catch (err) {
			if (!stopped) said = (err as Error).message;
		} finally {
			doing = job = '';
		}
	}
	function stop() {
		stopped = true;
		work.engine.stop();
		if (job) void cancelOnRig(job);
		doing = '';
	}
	const name = $derived(`${stem(work.pdf?.file.name ?? work.source!.name)}.txt`);
	async function copy() {
		said = await navigator.clipboard.writeText(text).then(() => 'Copied', () => 'This browser wouldn’t copy it');
	}
	async function keep() {
		said = 'Saving…';
		said = await toCosmo(new Blob([text], { type: 'text/plain' }), name, work.cosmo?.folder ?? '', 'Text read in Studio').then(() => `${name} is in Cosmo`, (err: Error) => err.message);
	}
</script>

{#if doing}
	<div class="s-row"><span class="s-note" role="status">{doing}</span><button type="button" class="s-chip" onclick={stop}>Stop</button></div>
{:else}
	<div class="s-row">
		<button type="button" class="s-chip" onclick={() => go([work.source!], false)}>{now === undefined ? 'Read it' : 'Read it again'}</button>
		{#if work.items.length > 1}<button type="button" class="s-chip" onclick={() => go(work.items, false)}>Read all {work.items.length}</button>{/if}
		{#if work.rig}<button type="button" class="s-chip" onclick={() => go(work.items.length > 1 ? work.items : [work.source!], true)}>{work.items.length > 1 ? 'All on the rig' : 'On the rig'}, with formulas</button>{/if}
	</div>
	{#if work.rig}<input type="text" aria-label="What it’s about, for the rig" placeholder="What it’s about, for the rig" autocomplete="off" bind:value={hint} />{/if}
{/if}
{#if now === '' && !doing}<p class="s-note">No words were found in it.</p>{/if}
{#if text}
	<textarea readonly rows="8" aria-label="The text" value={text}></textarea>
	<div class="s-row">
		<button type="button" class="s-chip" onclick={copy}>Copy</button>
		<button type="button" class="s-chip" onclick={() => download(new Blob([text], { type: 'text/plain' }), name)}>Save as .txt</button>
		{#if work.owner}<button type="button" class="s-chip" onclick={keep}>To Cosmo</button>{/if}
	</div>
{/if}
{#if said}<p class="s-note" role="status">{said}</p>{/if}

<style>
	textarea, input { box-sizing: border-box; width: 100%; padding: 0.7rem 0.8rem; border: 0; border-radius: 12px; background: var(--mp-bg-subtle); color: inherit; font: 1rem/1.45 var(--ui-font); resize: vertical; }
	input { height: 44px; }
</style>
