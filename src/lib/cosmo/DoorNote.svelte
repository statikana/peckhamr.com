<!-- At the Tailscale address, once per device: should peckhamr.com send it here from now on? -->
<script lang="ts">
	import { onMount } from 'svelte';
	import { onTailnet, PUBLIC_ORIGIN } from '../doors';

	let show = $state(false);
	onMount(() => {
		try {
			show = onTailnet() && !localStorage.getItem('cosmo-door');
		} catch {
			// storage is off: don't ask every time
		}
	});
	function answered() {
		show = false;
		try {
			localStorage.setItem('cosmo-door', '1');
		} catch {}
	}
</script>

{#if show}
	<div class="door" role="status">
		<p>Open Cosmo and Status here from now on, also from peckhamr.com? No sign-in needed on this device. You can change it under Account.</p>
		<a class="cv-btn main" href="{PUBLIC_ORIGIN}/api/door?to=tailnet" onclick={answered}>Yes</a>
		<button type="button" class="cv-btn" onclick={answered}>No</button>
	</div>
{/if}

<style>
	.door { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; padding: 0.6rem 0.9rem; border-bottom: 1px solid var(--mp-border-strong); font: 0.84rem/1.4 var(--ui-font); }
	p { flex: 1 1 16rem; margin: 0; }
</style>
