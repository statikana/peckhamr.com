<script lang="ts">
	/** Shown instead of the disks when this device or sign-in may not open them. */
	let { needs, tailnetUrl }: { needs: string; tailnetUrl: string } = $props();
	const next = encodeURIComponent('/cosmo/?rig');
</script>

<div class="cv">
	<div class="card">
		{#if needs === 'fresh-sign-in'}
			<h1>Sign in again to open the rig</h1>
			<p>Outside access is on, but it needs a Google or GitHub sign-in from the last 12 hours, with your main account.</p>
			<div class="row">
				<a class="cv-btn main" href="/api/auth?action=login&provider=google&select=1&next={next}">Continue with Google</a>
				<a class="cv-btn" href="/api/auth?action=login&provider=github&next={next}">Continue with GitHub</a>
			</div>
		{:else}
			<h1>Open this over Tailscale</h1>
			<p>The rig's disks are closed to the open internet. On a device with Tailscale connected, use the button.</p>
			{#if tailnetUrl}<div class="row"><a class="cv-btn main" href="{tailnetUrl}/cosmo/#rig">Open over Tailscale</a></div>{/if}
			<p class="small">On a device without Tailscale: first go there on one that has it, and choose "Allow for 12 hours". Then come back here.</p>
		{/if}
	</div>
</div>

<style>
	.card { align-self: start; justify-self: center; width: min(30rem, calc(100% - 2rem)); box-sizing: border-box; margin-top: 10vh; padding: 1.7rem; background: var(--mp-bg-elevated); border: 1px solid var(--mp-border); border-radius: var(--r-md); font: 0.92rem/1.5 var(--ui-font); color: var(--mp-text-body); }
	h1 { margin: 0 0 0.5rem; font: 600 1.3rem var(--ui-font); color: var(--mp-text); }
	p { margin: 0 0 1.1rem; }
	.small { margin: 1.1rem 0 0; font-size: 0.8rem; color: var(--mp-text-muted); }
	.row { display: flex; flex-wrap: wrap; gap: 0.5rem; }
</style>
