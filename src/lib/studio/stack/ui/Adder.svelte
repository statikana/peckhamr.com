<script lang="ts">
	/** All actions, in groups and with a search. From the bottom on a phone, a window elsewhere. */
	import { GROUPS, type Action } from '../action.ts';
	import Icon from './Icon.svelte';
	import { search } from './search.ts';

	let { actions, onpick, onclose }: { actions: Action[]; onpick: (action: Action) => void; onclose: () => void } = $props();
	let box = $state<HTMLDialogElement>();
	let query = $state('');
	const touch = matchMedia('(pointer: coarse)').matches;
	const found = $derived(query.trim() ? search(actions, query) : null);
	const groups = $derived(found ? [{ name: '', of: found }] : GROUPS.map((name) => ({ name, of: actions.filter((a) => a.group === name) })).filter((g) => g.of.length));

	$effect(() => {
		const dialog = box!;
		// What the keyboard on the screen leaves free.
		const screen = window.visualViewport;
		const fit = () => {
			dialog.style.setProperty('--top', `${screen?.offsetTop ?? 0}px`);
			dialog.style.setProperty('--free', `${screen?.height ?? innerHeight}px`);
		};
		fit();
		screen?.addEventListener('resize', fit);
		screen?.addEventListener('scroll', fit);
		dialog.showModal();
		return () => {
			screen?.removeEventListener('resize', fit);
			screen?.removeEventListener('scroll', fit);
		};
	});
	const pick = (action: Action) => {
		onpick(action);
		box?.close();
	};
	/** With the arrow keys from one to the next, as they lie. */
	function key(e: KeyboardEvent) {
		const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
		const all = [...box!.querySelectorAll<HTMLElement>('.one')];
		const at = all.indexOf(document.activeElement as HTMLElement);
		if (!step || (at < 0 && e.key !== 'ArrowDown')) return;
		e.preventDefault();
		if (at + step < 0) box!.querySelector('input')?.focus();
		else all[Math.min(all.length - 1, at + step)]?.focus();
	}
</script>

<!-- A click beside it closes it: the dialog itself is only hit there. -->
<dialog class="stack" aria-label="All actions" bind:this={box} {onclose} onclick={(e) => e.target === box && box.close()} onkeydown={key}>
	<div class="sheet">
		<form onsubmit={(e) => (e.preventDefault(), found?.[0] && pick(found[0]))}>
			<Icon name="search" />
			<!-- On a phone the keyboard stays away until the field is tapped. -->
			<!-- svelte-ignore a11y_autofocus -->
			<input type="search" placeholder="Lighter, make smaller, webp…" aria-label="Search the actions" autocomplete="off" enterkeyhint="go" autofocus={!touch} bind:value={query} />
			<button type="button" class="s-icon" aria-label="Close" onclick={() => box?.close()}><Icon name="close" /></button>
		</form>
		<!-- svelte-ignore a11y_autofocus -->
		<div class="list" tabindex="-1" autofocus={touch}>
			{#each groups as g (g.name)}
				{#if g.name}<h2 class="s-label">{g.name}</h2>{/if}
				<div class="group">
					{#each g.of as a (a.id)}<button type="button" class="one" onclick={() => pick(a)}><Icon path={a.icon} size={22} />{a.name}</button>{/each}
				</div>
			{/each}
			{#if found && !found.length}<p class="s-note">Nothing here does that. Other words may find it.</p>{/if}
		</div>
	</div>
</dialog>

<style>
	dialog { box-sizing: border-box; width: min(34rem, calc(100vw - 2rem)); max-width: none; max-height: min(40rem, calc(100vh - 4rem)); margin: 6vh auto auto; padding: 0; border: 1px solid var(--mp-border); border-radius: var(--r-lg); background: var(--mp-bg-elevated); color: var(--mp-text); overflow: hidden; }
	dialog[open] { display: flex; }
	dialog::backdrop { background: rgba(20, 14, 26, 0.45); }
	.sheet { display: flex; flex-direction: column; flex: 1; min-height: 0; }
	form { display: flex; align-items: center; gap: 0.6rem; flex: none; padding: 0.4rem 0.4rem 0.4rem 1.1rem; border-bottom: 1px solid var(--mp-border); color: var(--mp-text-muted); }
	input { flex: 1; min-width: 0; height: 44px; padding: 0; border: 0; outline: none; background: none; color: var(--mp-text); font: 1rem var(--ui-font); }
	input::-webkit-search-cancel-button { display: none; }
	.sheet input:focus-visible { outline: none; }
	.list { flex: 1; outline: none; overflow-y: auto; overscroll-behavior: contain; padding: 0.8rem 0.9rem calc(0.9rem + env(safe-area-inset-bottom)); }
	h2 { margin: 0.7rem 0.4rem 0.35rem; font-weight: 600; }
	h2:first-child { margin-top: 0; }
	.group { display: grid; grid-template-columns: repeat(auto-fill, minmax(9.6rem, 1fr)); gap: 0.35rem; }
	.one { display: flex; align-items: center; gap: 0.65rem; min-height: 48px; padding: 0.4rem 0.7rem; border: 0; border-radius: 12px; background: var(--mp-bg-subtle); font-size: 0.9rem; line-height: 1.2; text-align: left; cursor: pointer; }
	.one :global(svg) { color: var(--hot-2); }
	.one:hover { background: var(--mp-border); }
	@media (max-width: 760px) {
		dialog { position: fixed; inset: auto 0 auto 0; top: var(--top); width: 100%; height: var(--free); max-height: none; margin: 0; padding-top: min(4.5rem, 12vh); border: 0; border-radius: 0; background: none; }
		.sheet { border-radius: var(--r-lg) var(--r-lg) 0 0; background: var(--mp-bg-elevated); }
	}
</style>
