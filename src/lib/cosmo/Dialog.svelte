<script lang="ts">
	import { onMount, type Snippet } from 'svelte';

	/** A small question with one answer: a name, a folder, a yes. */
	let { title, confirm, danger = false, onsubmit, onclose, children }: { title: string; confirm: string; danger?: boolean; onsubmit: () => void | Promise<void>; onclose: () => void; children: Snippet } = $props();
	let box = $state<HTMLDialogElement | null>(null);
	let busy = $state(false);
	let error = $state('');
	onMount(() => box?.showModal());

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		busy = true;
		error = '';
		try {
			await onsubmit();
			box?.close();
		} catch (err) {
			error = (err as Error).message;
		} finally {
			busy = false;
		}
	}
</script>

<dialog bind:this={box} {onclose}>
	<form onsubmit={submit}>
		<h2>{title}</h2>
		{@render children()}
		{#if error}<p class="err">{error}</p>{/if}
		<div class="acts">
			<button type="button" class="cv-btn" onclick={() => box?.close()}>Cancel</button>
			<button type="submit" class="cv-btn {danger ? 'danger' : 'main'}" disabled={busy}>{confirm}</button>
		</div>
	</form>
</dialog>

<style>
	dialog { width: min(25rem, calc(100vw - 2rem)); box-sizing: border-box; padding: 1.3rem; border: 1px solid var(--mp-border); border-radius: var(--r-md); background: var(--mp-bg-elevated); color: var(--mp-text-body); font: 0.86rem/1.5 var(--ui-font); }
	dialog::backdrop { background: rgba(20, 14, 26, 0.45); }
	form { display: grid; gap: 0.8rem; }
	h2 { margin: 0; font: 600 1.05rem var(--ui-font); color: var(--mp-text); overflow-wrap: anywhere; }
	dialog :global(input), dialog :global(select) { width: 100%; box-sizing: border-box; padding: 0.6rem 0.7rem; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background: var(--mp-bg); color: var(--mp-text); font: 1rem var(--ui-font); }
	dialog :global(p) { margin: 0; }
	.err { color: var(--mp-red); }
	.acts { display: flex; justify-content: flex-end; gap: 0.5rem; }
</style>
