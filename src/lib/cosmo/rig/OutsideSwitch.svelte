<script lang="ts">
	import { invalidateAll } from '$app/navigation';

	/** Access from outside Tailscale: on for 12 hours at a time. */
	let { openUntil, via }: { openUntil: number; via: string } = $props();
	let busy = $state(false);
	let error = $state('');

	async function set(on: boolean) {
		busy = true;
		error = '';
		try {
			const res = await fetch('/cosmo/rig/api', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'outside', on })
			});
			if (!res.ok) throw new Error((await res.json()).error);
			await invalidateAll();
		} catch (err) {
			error = (err as Error).message;
		} finally {
			busy = false;
		}
	}
	const until = $derived(new Date(openUntil).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }));
</script>

<section class="outside" class:on={!!openUntil}>
	<div>
		<strong>Outside access {openUntil ? 'on' : 'off'}</strong>
		<p>{openUntil ? `Until ${until}. Other devices need a new Google or GitHub sign-in at peckhamr.com.` : 'The rig opens over Tailscale only.'}</p>
		{#if error}<p class="err">{error}</p>{/if}
	</div>
	{#if openUntil}
		<button type="button" disabled={busy} onclick={() => set(false)}>Turn off</button>
	{:else if via === 'tailnet'}
		<button type="button" disabled={busy} onclick={() => set(true)}>Allow for 12 hours</button>
	{/if}
</section>

<style>
	.outside { display: grid; gap: 0.6rem; padding: 0.8rem; border-radius: var(--r-sm); border: 1px solid var(--mp-border); font: 0.78rem/1.4 var(--ui-font); color: var(--mp-text-muted); }
	.outside.on { border-color: var(--mp-accent); }
	strong { color: var(--mp-text); }
	p { margin: 0.2rem 0 0; }
	.err { color: var(--mp-red); }
	button { justify-self: start; padding: 0.4rem 0.75rem; border-radius: var(--r-sm); border: 1px solid var(--mp-border-strong); background: none; color: var(--mp-text); font: 600 0.76rem var(--ui-font); cursor: pointer; }
	button:hover { border-color: var(--mp-accent); }
</style>
