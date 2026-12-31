<script lang="ts">
	/** A recipe that was just asked for, by its link or its text: how far it is, then the recipe, or why there is none. */
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { jsonLines } from '../cosmo/rig/paths.ts';
	import { evening, pasted, rememberEvening, rememberPasted, type Pasted } from './device.ts';
	import type { Units } from './measure.ts';
	import { foundBy, STAGES, type News, type Reading, type Stage } from './reading.ts';
	import { isWeb } from './recipe.ts';
	import RecipeView from './RecipeView.svelte';

	let { from, text, again, units }: { from: string; text: string; again: boolean; units: Units } = $props();
	let stage = $state<Stage | null>(null);
	let reading = $state<Reading | null>(null);
	let error = $state('');
	let paste = $state(false);
	let given = $state('');
	let keeping = $state(false);
	let trouble = $state('');
	let source = $state<Pasted | null>(null);
	let over = false;

	const inView = () =>
		new Promise<void>((done) => {
			if (document.visibilityState === 'visible') return done();
			document.addEventListener('visibilitychange', () => done(), { once: true });
		});

	/** A phone that locks cuts the line, but the rig goes on: ask again, and it's there. */
	async function get() {
		error = trouble = '';
		stage = 'page';
		const body = JSON.stringify({ action: 'read', ...(source ? { text: source.text } : { from }), again });
		for (let tries = 0; !over; tries++) {
			try {
				const res = await fetch('/cosmo/recipes/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
				if (res.status === 403) return void (error = 'You’re signed out. Reload the page to sign in again.');
				if (!res.ok) throw new Error(String(res.status));
				for await (const news of jsonLines<News>(res)) {
					if (over) return;
					if ('stage' in news) stage = news.stage;
					else if ('error' in news) return void ([error, paste] = [news.error, !!news.paste]);
					else if ('reading' in news) {
						reading = source?.source ? { ...news.reading, recipe: { ...news.reading.recipe, source: source.source } } : news.reading;
						if (source) rememberPasted({ ...source, reading }, text);
						return;
					}
				}
				throw new Error('cut off');
			} catch {
				if (tries >= 4) return void ([error, paste] = [navigator.onLine ? 'The site isn’t answering.' : 'You’re offline.', false]);
				await inView();
				await new Promise((r) => setTimeout(r, 700 * (tries + 1)));
			}
		}
	}

	onMount(() => {
		source = text ? pasted(text) : null;
		if (source?.reading) reading = source.reading;
		else if (text && !source) [error, paste] = ['That text isn’t on this device any more. Paste it again.', true];
		else void get();
		return () => (over = true);
	});

	const usePaste = (e: Event) => {
		e.preventDefault();
		if (given.trim()) void goto(`/cosmo/recipes/?text=${rememberPasted({ text: given.trim(), source: from || source?.source || '' })}`);
	};

	async function keep() {
		if (keeping) return;
		keeping = true;
		trouble = '';
		try {
			const res = await fetch('/cosmo/recipes/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'keep', recipe: reading?.recipe }) });
			if (!res.ok) throw new Error();
			const { id, there } = (await res.json()) as { id: string; there: boolean };
			// How far they were goes along.
			const far = evening(text || from);
			if (far && !evening(id)) rememberEvening(id, far);
			// With its link, the page says that it was there already.
			const link = there && reading?.recipe.source;
			await goto(link ? `/cosmo/recipes/?from=${encodeURIComponent(link)}` : `/cosmo/recipes/?id=${id}`, { replaceState: true });
		} catch {
			trouble = 'Not kept: the site isn’t answering. Try it once more.';
		}
		keeping = false;
	}
</script>

{#if reading}
	<RecipeView recipe={reading.recipe} {units} key={text || from}>
		{#snippet top()}
			<div class="acts">
				<button type="button" class="cv-btn main" disabled={keeping} onclick={keep}>{keeping ? 'Keeping…' : 'Keep'}</button>
				<button type="button" class="cv-btn" onclick={() => print()}>Print</button>
			</div>
			{#if trouble}<p class="err" role="alert">{trouble}</p>{/if}
			<p class="how">{foundBy(reading!, !!text)}{#if !reading!.recipe.ingredients.length} It has no list of ingredients.{:else if !reading!.recipe.steps.length} It has no steps.{/if}</p>
		{/snippet}
	</RecipeView>
{:else if error}
	<div class="none">
		<p role="alert">{error}</p>
		<div class="acts">
			<button type="button" class="cv-btn" onclick={get}>Try again</button>
			{#if isWeb(from)}<a class="cv-btn" href={from} target="_blank" rel="noreferrer noopener">Open the page</a>{/if}
		</div>
		{#if paste}
			<form onsubmit={usePaste}>
				<label for="given">Or copy everything on the page and paste it here:</label>
				<textarea id="given" rows="7" bind:value={given}></textarea>
				<button class="cv-btn main" disabled={!given.trim()}>Find the recipe</button>
			</form>
		{/if}
	</div>
{:else}
	<div class="none" role="status">
		<p>{stage === 'page' && text ? 'Reading the text…' : STAGES[stage ?? 'page']}</p>
		{#if stage === 'model'}<p class="how">This can take a minute. It goes on if you leave.</p>{/if}
	</div>
{/if}

<style>
	.acts { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.9rem; }
	.acts :global(.cv-btn), form button { display: inline-flex; align-items: center; min-height: 2.75rem; }
	.how { margin: 0.7rem 0 0; font-size: 0.86rem; color: var(--mp-text-muted); }
	.err { margin: 0.7rem 0 0; color: var(--mp-red); }
	.none { max-width: 38rem; padding: 1.5rem 0; font-size: 1.02rem; }
	.none p { margin: 0; overflow-wrap: anywhere; }
	form { margin-top: 1.6rem; display: grid; justify-items: start; gap: 0.6rem; }
	label { font-size: 0.92rem; color: var(--mp-text-muted); }
	textarea { width: 100%; box-sizing: border-box; padding: 0.7rem; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background: var(--mp-bg-elevated); color: var(--mp-text); font: 1rem/1.4 var(--ui-font); }
	@media print { .acts, .how, .err { display: none; } }
</style>
