<script lang="ts">
	import { page } from '$app/state';
	import { replaceState } from '$app/navigation';

	/**
	 * Surfaces `?auth_error=…&auth_reason=…` redirects from src/lib/server/auth/oauth.ts
	 * (any page), then strips the parameters so a refresh doesn't repeat them.
	 */
	const MESSAGES: Record<string, { text: string; dev: string }> = {
		google_not_configured: {
			text: "Google sign-in isn't set up on this server.",
			dev: 'Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .dev.vars and restart the dev server.'
		},
		github_not_configured: {
			text: "GitHub sign-in isn't set up on this server.",
			dev: 'Add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET to .dev.vars and restart the dev server.'
		},
		access_denied: { text: 'Sign-in was cancelled.', dev: '' },
		state_mismatch: {
			text: 'Sign-in expired or was started in another tab. Please try again.',
			dev: ''
		},
		google_token_failed: { text: 'Google sign-in failed.', dev: '' },
		github_token_failed: { text: 'GitHub sign-in failed.', dev: '' },
		oauth_exception: { text: 'Sign-in failed on the server.', dev: '' },
		missing_code: { text: 'Sign-in failed: no authorization code was returned.', dev: '' }
	};

	let notice = $state<{ text: string; dev: string; reason: string } | null>(null);

	$effect(() => {
		const code = page.url.searchParams.get('auth_error');
		if (!code) return;
		const reason = page.url.searchParams.get('auth_reason') || '';
		notice = {
			...(MESSAGES[code] ?? { text: `Sign-in failed (${code}).`, dev: '' }),
			reason: reason.replace(/_/g, ' ')
		};
		const url = new URL(page.url.href);
		url.searchParams.delete('auth_error');
		url.searchParams.delete('auth_reason');
		// Defer: replaceState must not run during the navigation that set the URL.
		queueMicrotask(() => replaceState(url, page.state));
	});
</script>

{#if notice}
	<div class="auth-notice" role="alert">
		<span class="icon" aria-hidden="true">!</span>
		<div class="body">
			<strong>{notice.text}</strong>
			{#if notice.reason}<span>Reason: {notice.reason}</span>{/if}
			{#if import.meta.env.DEV && notice.dev}<span>{notice.dev}</span>{/if}
		</div>
		<button type="button" onclick={() => (notice = null)} aria-label="Dismiss">×</button>
	</div>
{/if}

<style>
	.auth-notice {
		position: fixed;
		left: 50%;
		bottom: 1.25rem;
		transform: translateX(-50%);
		z-index: 9500;
		display: flex;
		align-items: flex-start;
		gap: 0.75rem;
		width: min(34rem, calc(100vw - 2rem));
		padding: 0.9rem 1rem;
		border-radius: 20px;
		background: var(--card-solid);
		color: var(--ink);
		font-family: var(--sans);
		font-size: 0.9rem;
		box-shadow: 0 24px 60px -30px rgba(42, 34, 51, 0.6);
	}
	.icon {
		display: grid;
		place-items: center;
		flex: none;
		width: 1.6rem;
		height: 1.6rem;
		border-radius: 50%;
		background: var(--grad);
		color: #fff;
		font-weight: 700;
	}
	.body {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		flex: 1;
		line-height: 1.4;
	}
	.body span {
		color: var(--soft);
		font-size: 0.84rem;
	}
	button {
		border: none;
		background: none;
		color: var(--soft);
		font-size: 1.2rem;
		line-height: 1;
		cursor: pointer;
	}
	button:hover {
		color: var(--ink);
	}
</style>
