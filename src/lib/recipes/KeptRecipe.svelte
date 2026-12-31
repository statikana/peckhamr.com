<script lang="ts">
	/** A kept recipe: its file in Cosmo, shown, with notes, and its text to edit with the result next to it. */
	import { untrack } from 'svelte';
	import { beforeNavigate, goto, invalidateAll } from '$app/navigation';
	import { driveAction } from '../cosmo/drive/api.ts';
	import Dialog from '../cosmo/Dialog.svelte';
	import { showDay } from '../blog/post.ts';
	import type { Units } from './measure.ts';
	import { fileNameOf, isWeb, parseRecipe, withNotes, type KeptRecipe } from './recipe.ts';
	import RecipeView from './RecipeView.svelte';

	let { kept, units, from }: { kept: { id: string; name: string; text: string; sha: string; recipe: KeptRecipe }; units: Units; /** The link that led here. */ from: string } = $props();
	const { id } = untrack(() => kept);

	let text = $state(untrack(() => kept.text));
	let sha = untrack(() => kept.sha);
	let name = $state(untrack(() => kept.name.replace(/\.md$/i, '')));
	const recipe = $derived(parseRecipe(text, `${name}.md`));

	let editing = $state(false);
	let draft = $state('');
	let title = $state('');
	let look = $state(false);
	let deleting = $state(false);
	let saving = $state(false);
	let trouble = $state('');
	let notes = $state(untrack(() => kept.recipe.notes));

	const changed = $derived(editing ? draft !== text || title.trim() !== name : notes.trim() !== recipe.notes.trim());
	const hashOf = async (b: BufferSource) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');

	/** Only over what was opened: another device or editor may have written to the file. */
	async function save(next: string): Promise<boolean> {
		if (saving) return false;
		saving = true;
		trouble = '';
		try {
			if (next !== text) {
				const bytes = new TextEncoder().encode(next);
				const said = await fetch('/cosmo/api', { method: 'POST', headers: { 'Content-Type': 'text/markdown', 'X-Source-Device': 'recipes', 'X-Replace-Id': id, 'X-If-Sha256': sha }, body: bytes }).then((r) => r.json(), () => null);
				if (!said?.ok) throw new Error(said?.error?.startsWith('It changed') ? 'The file changed in Cosmo since you opened it, so nothing was saved. Copy your text, then reload.' : said?.error || 'Not saved: the site isn’t answering. Your text is still here.');
				sha = await hashOf(bytes);
				text = next;
			}
			return true;
		} catch (err) {
			trouble = (err as Error).message;
			return false;
		} finally {
			saving = false;
		}
	}
	async function saveEdit() {
		if (!(await save(draft))) return;
		const wanted = title.trim();
		if (wanted && wanted !== name) {
			try {
				await driveAction({ action: 'rename', id, name: fileNameOf(wanted) });
				// Cosmo may have called it something else, if there's one of that name.
				await invalidateAll();
				name = kept.name.replace(/\.md$/i, '');
			} catch (err) {
				return void (trouble = `The text is saved, but not the name: ${(err as Error).message}`);
			}
		}
		notes = recipe.notes;
		editing = false;
	}
	function edit() {
		[draft, title, look, trouble, editing] = [text, name, false, '', true];
		scrollTo(0, 0);
	}
	const cancel = () => (!changed || confirm('Leave without saving?')) && ((editing = false), (trouble = ''));
	const remove = async () => {
		await driveAction({ action: 'trash', id });
		notes = recipe.notes;
		await goto('/cosmo/recipes/', { replaceState: true });
	};

	beforeNavigate((nav) => {
		if (!changed) return;
		if (nav.willUnload || !confirm('Leave without saving?')) nav.cancel();
	});
</script>

{#if editing}
	<div class="edit" class:look>
		<div class="acts top">
			<button type="button" class="cv-btn main" disabled={saving || !title.trim()} onclick={saveEdit}>{saving ? 'Saving…' : 'Save'}</button>
			<button type="button" class="cv-btn" onclick={cancel}>Cancel</button>
			<button type="button" class="cv-btn swap" onclick={() => (look = !look)}>{look ? 'Text' : 'Result'}</button>
		</div>
		{#if trouble}<p class="err" role="alert">{trouble}</p>{/if}
		<div class="text">
			<input aria-label="Name" bind:value={title} maxlength="120" />
			<textarea aria-label="The recipe as Markdown" bind:value={draft} spellcheck="false"></textarea>
		</div>
		<div class="result"><RecipeView recipe={parseRecipe(draft, `${title}.md`)} {units} cooking={false} /></div>
	</div>
{:else}
	<RecipeView {recipe} {units} key={id}>
		{#snippet top()}
			<div class="acts">
				<button type="button" class="cv-btn" onclick={() => print()}>Print</button>
				<button type="button" class="cv-btn" onclick={edit}>Edit</button>
				<button type="button" class="cv-btn danger" onclick={() => (deleting = true)}>Delete</button>
			</div>
			<p class="how">
				{#if from}You have this one{recipe.kept ? `, kept ${showDay(recipe.kept)}` : ''}. <a href="/cosmo/recipes/?from={encodeURIComponent(from)}&again=1">Get it from the page again</a>{:else if recipe.kept}Kept {showDay(recipe.kept)}{/if}
			</p>
		{/snippet}
		{#snippet end()}
			<section class="notes" class:empty={!notes.trim()}>
				<h2><label for="notes">Notes</label></h2>
				<textarea id="notes" bind:value={notes} rows={Math.max(2, notes.split('\n').length + 1)} placeholder="Less sugar next time…"></textarea>
				<p class="printed">{notes}</p>
				{#if changed}<button type="button" class="cv-btn main" disabled={saving} onclick={() => save(withNotes(text, notes))}>{saving ? 'Saving…' : 'Save notes'}</button>{/if}
				{#if trouble}<p class="err" role="alert">{trouble}</p>{/if}
			</section>
		{/snippet}
	</RecipeView>
{/if}

{#if deleting}
	<Dialog title="Delete “{name}”?" confirm="Delete" danger onsubmit={remove} onclose={() => (deleting = false)}><p>It goes to Cosmo’s trash.</p></Dialog>
{/if}

<style>
	.acts { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.9rem; }
	.acts .cv-btn, .notes .cv-btn { min-height: 2.75rem; }
	.how { margin: 0.7rem 0 0; font-size: 0.86rem; color: var(--mp-text-muted); }
	.how a { color: var(--mp-accent-secondary); }
	.how:not(:has(*)):empty { display: none; }
	.err { margin: 0.7rem 0 0; color: var(--mp-red); }
	.notes { max-width: 40rem; margin-top: 2rem; }
	h2 { margin: 0 0 0.5rem; font: 600 0.82rem var(--ui-font); color: var(--mp-text-muted); }
	textarea, input { width: 100%; box-sizing: border-box; padding: 0.7rem; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background: var(--mp-bg-elevated); color: var(--mp-text); font: 1rem/1.45 var(--ui-font); }
	.notes textarea { display: block; margin-bottom: 0.6rem; resize: vertical; }
	.printed { display: none; margin: 0; white-space: pre-line; }

	.edit { display: grid; gap: 0.8rem; }
	.edit .top { position: sticky; z-index: 2; top: 0; margin: 0; padding: 0.5rem 0; background: var(--mp-bg); }
	.text { display: grid; gap: 0.6rem; align-content: start; }
	.text textarea { min-height: 65dvh; font: 0.95rem/1.5 var(--mono-font); resize: vertical; }
	@media (max-width: 799px) {
		.text textarea { font-size: 1rem; }
		.edit.look .text, .edit:not(.look) .result { display: none; }
	}
	@media (min-width: 800px) {
		.edit { grid-template-columns: 1fr 1fr; column-gap: 2rem; }
		.edit .top, .edit .err { grid-column: 1 / -1; }
		.swap { display: none; }
	}
	@media print {
		.acts, .how, .err, .notes textarea, .notes.empty, .notes button, .edit .text { display: none; }
		.edit .result, .printed { display: block; }
		.notes { max-width: none; margin-top: 0.8em; break-inside: avoid; }
		h2 { margin: 0 0 0.2em; font-size: 1.05em; color: #000; }
	}
</style>
