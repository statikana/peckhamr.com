<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import Menu from '../cosmo/Menu.svelte';
	import { scrollToward, untouched } from '../cosmo/scroll';
	import { loadNotes } from '../notes/client';
	import { groupNotes, type NoteSummaryItem } from '../notes/organization';
	import AskEarlier from './AskEarlier.svelte';
	import AskForm from './AskForm.svelte';
	import AskTurn from './AskTurn.svelte';
	import { asker } from './asker.svelte';

	/**
	 * Ask: questions about the class notes and everything in Cosmo, answered by the rig's own model. Owner
	 * only. An open conversation, or else what was asked earlier, and under both the next question.
	 */
	let {
		id = '',
		about = '',
		onid
	}: {
		/** The conversation in the address. */
		id?: string;
		/** What a new one is about (about.ts). */
		about?: string;
		/** A new conversation has its id, or the open one is gone (''). */
		onid: (id: string) => void;
	} = $props();

	// Copies: the page around this builds its props again all the time (cosmo/rig/FileContent.svelte).
	const wanted = $derived(id);
	const subject = $derived(about);
	$effect(() => {
		const [open, on] = [wanted, subject];
		untrack(() => {
			if (open) asker.open(open);
			else if (on || asker.id) asker.begin(on || undefined);
		});
	});
	$effect(() => {
		const { id } = asker;
		if (id !== untrack(() => wanted)) onid(id);
	});

	let notes = $state.raw<NoteSummaryItem[]>([]);
	const courses = $derived(groupNotes(notes).map((c) => c.meta));
	onMount(() => {
		void loadNotes().then((d) => (notes = d.notes), () => {});
		const back = () => document.visibilityState === 'visible' && asker.refresh();
		document.addEventListener('visibilitychange', back);
		return () => document.removeEventListener('visibilitychange', back);
	});

	let turns = $state<HTMLElement | null>(null);
	/** The last question at the top, with room for its answer under it. */
	const toLast = (behavior?: ScrollBehavior) => turns?.lastElementChild && scrollToward(turns.lastElementChild, 'top', behavior);
	// Opened again: where it ended. What's above that is still being typeset, and pushes it down.
	$effect(() => {
		if (!turns || asker.opening || untrack(() => asker.turns.length) < 2) return;
		const still = untouched(3000);
		const hold = new ResizeObserver(() => void (still.aborted ? hold.disconnect() : toLast()));
		hold.observe(turns);
		return () => hold.disconnect();
	});

	let menu = $state.raw<{ x: number; y: number } | null>(null);
	const remove = () => asker.remove(asker.id).catch(() => (asker.problem = 'That didn’t get through, so it’s still there.'));
</script>

<div class="ask cv-main">
	{#if asker.id}
		<header>
			<a class="cv-btn" href="#ask">Earlier</a>
			<a class="cv-btn" href="#ask">New question</a>
			<button type="button" aria-label="Actions for this conversation" onclick={(e) => { const b = e.currentTarget.getBoundingClientRect(); menu = { x: b.right - 180, y: b.bottom }; }}>⋯</button>
		</header>
	{/if}
	<!-- Only hidden while a conversation is open: Back finds the search and the place in it as they were. -->
	<div class="cv-scroll" hidden={!!asker.id}><div class="column"><AskEarlier shown={!asker.id} /></div></div>
	{#if asker.id}
		<div class="cv-scroll talk">
			{#if asker.opening}<p class="cv-msg">{asker.offline ? 'Can’t reach the site. The rig may be off or restarting.' : 'Loading…'}</p>{/if}
			<div class="column turns" bind:this={turns}>
				{#each asker.turns as t, i (t.n)}
					<AskTurn turn={t} id={asker.id} {notes} sameAbout={t.about === (asker.turns[i - 1]?.about ?? '')} offline={asker.offline} onagain={asker.busy ? undefined : () => asker.again(t)} />
				{/each}
			</div>
		</div>
	{/if}
	<AskForm {courses} onsent={() => toLast('smooth')} />
</div>

{#if menu}
	<Menu at={menu} title="This conversation" onclose={() => (menu = null)}>
		<button type="button" role="menuitem" class="danger" onclick={remove}>Delete for good</button>
	</Menu>
{/if}

<style>
	.ask { font-family: var(--ui-font); }
	header { display: flex; align-items: center; gap: 0.5rem; padding: 0.55rem 0.9rem; border-bottom: 1px solid var(--mp-border); }
	header button { width: 2.75rem; height: 2rem; margin-left: auto; border: 0; border-radius: 8px; background: none; color: var(--mp-text-muted); font-size: 1rem; cursor: pointer; }
	header button:hover { background: var(--mp-bg-subtle); }
	.column { max-width: 46rem; margin: 0 auto; }
	.talk { container-type: size; }
	.turns { display: grid; gap: 2rem; padding-top: 0.8rem; }
	/* Its question can always be at the top, so nothing moves while the answer is written. */
	.turns > :global(section:last-child:not(:first-child)) { min-height: 100cqh; }
	@media (max-width: 860px) {
		header .cv-btn { display: grid; place-items: center; }
		header .cv-btn, header button { box-sizing: border-box; height: 2.75rem; font-size: 0.86rem; }
	}
</style>
