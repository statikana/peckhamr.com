<script lang="ts">
	import { onDestroy } from 'svelte';
	import QRCode from 'qrcode';

	interface Props {
		nextPath?: string;
		deniedEmail?: string;
		oauthConfigured?: { google: boolean; github: boolean };
		onAuthenticated: () => void | Promise<void>;
	}

	let {
		nextPath = '/cosmo',
		deniedEmail = '',
		oauthConfigured = { google: true, github: true },
		onAuthenticated
	}: Props = $props();

	let mode = $state<'main' | 'pair' | 'key'>('main');
	let pairCode = $state('');
	let pairFormatted = $state('');
	let pairSecret = $state('');
	let pairQrDataUrl = $state('');
	let pairApproveUrl = $state('');
	let pairExpiresAt = $state(0);
	let pairBusy = $state(false);
	let pairError = $state('');
	let pollTimer: ReturnType<typeof setInterval> | null = null;

	let keyInput = $state('');
	let keyBusy = $state(false);
	let keyError = $state('');

	function stopPolling() {
		if (pollTimer) {
			clearInterval(pollTimer);
			pollTimer = null;
		}
	}

	onDestroy(stopPolling);

	async function startPairing() {
		stopPolling();
		mode = 'pair';
		pairBusy = true;
		pairError = '';
		pairCode = '';
		pairFormatted = '';
		pairQrDataUrl = '';
		try {
			const res = await fetch('/api/auth', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'pair_start' })
			});
			const data = (await res.json()) as {
				ok?: boolean;
				error?: string;
				code?: string;
				formatted_code?: string;
				poll_secret?: string;
				expires_at?: number;
				approve_url?: string;
			};
			if (!data.ok || !data.code || !data.poll_secret) {
				throw new Error(data.error || 'Could not start pairing');
			}
			pairCode = data.code;
			pairFormatted = data.formatted_code || data.code;
			pairSecret = data.poll_secret;
			pairExpiresAt = data.expires_at || 0;
			pairApproveUrl = data.approve_url || `${window.location.origin}/cosmo?pair=${data.code}`;

			pairQrDataUrl = await QRCode.toDataURL(pairApproveUrl, {
				width: 200,
				margin: 2,
				color: { dark: '#19181a', light: '#fcfcfa' }
			});

			pollTimer = setInterval(async () => {
				try {
					const pr = await fetch('/api/auth', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							action: 'pair_poll',
							code: pairCode,
							poll_secret: pairSecret
						})
					});
					const pdata = (await pr.json()) as { ok?: boolean; status?: string };
					if (pdata.status === 'approved') {
						stopPolling();
						await onAuthenticated();
					} else if (pdata.status === 'expired') {
						stopPolling();
						pairError = 'Pairing code expired. Generate a fresh code.';
					}
				} catch {
					// transient network hiccup; keep polling
				}
			}, 2000);
		} catch (err: any) {
			pairError = err?.message || 'Pairing failed';
		} finally {
			pairBusy = false;
		}
	}

	async function unlockWithKey() {
		if (!keyInput.trim()) return;
		keyBusy = true;
		keyError = '';
		try {
			const res = await fetch('/api/auth', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'unlock_key', key: keyInput.trim() })
			});
			const data = (await res.json()) as { ok?: boolean; error?: string };
			if (!data.ok) {
				keyError = data.error || 'Invalid key';
				return;
			}
			keyInput = '';
			await onAuthenticated();
		} catch (err: any) {
			keyError = err?.message || 'Unlock failed';
		} finally {
			keyBusy = false;
		}
	}

	async function signOutWrongAccount() {
		await fetch('/api/auth', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'logout' })
		});
		await onAuthenticated();
	}

	const googleHref = $derived(
		`/api/auth?action=login&provider=google&select=1&next=${encodeURIComponent(nextPath)}`
	);
	const githubHref = $derived(
		`/api/auth?action=login&provider=github&next=${encodeURIComponent(nextPath)}`
	);
</script>

<div class="gate-shell">
	<div class="gate-card">
		<div class="gate-badge">cosmo drive</div>
		<h1>Sign in</h1>
		<p class="gate-sub">
			{#if oauthConfigured.google || oauthConfigured.github}Use a linked Google or GitHub account, or a pairing code from a device that's already signed in.
			{:else}Pair this device once with a code from one that's already signed in at peckhamr.com.{/if}
			Sessions last 90 days.
		</p>

		{#if deniedEmail}
			<div class="denied-box">
				<div>
					Signed in as <strong>{deniedEmail}</strong>, which isn't linked to your Drive yet.
					Switch accounts below, or add this email under <em>Devices & Accounts</em> on a signed-in device.
				</div>
				<button type="button" class="link-btn" onclick={signOutWrongAccount}>Sign out</button>
			</div>
		{/if}

		{#if mode === 'main'}
			<div class="auth-stack">
				{#if oauthConfigured.google}
					<a class="oauth-btn primary" href={googleHref}>
						<span class="oauth-glyph">G</span>
						<span>Continue with Google</span>
					</a>
				{/if}
				{#if oauthConfigured.github}
					<a class="oauth-btn" href={githubHref}>
						<span class="oauth-glyph">GH</span>
						<span>Continue with GitHub</span>
					</a>
				{/if}

				{#if oauthConfigured.google || oauthConfigured.github}<div class="divider"><span>or on a new device</span></div>{/if}

				<button type="button" class="oauth-btn pair" onclick={startPairing}>
					<span class="oauth-glyph">QR</span>
					<span>Pair with Phone / Laptop (6-digit code)</span>
				</button>

				<button type="button" class="subtle-toggle" onclick={() => (mode = 'key')}>
					Use Sync Key or Device Token instead
				</button>
			</div>
		{:else if mode === 'pair'}
			<div class="pair-box">
				{#if pairBusy}
					<p class="muted">Generating pairing code…</p>
				{:else if pairFormatted}
					<p class="pair-inst">
						Scan this QR on a signed-in phone, or open <strong>peckhamr.com/cosmo</strong> on any
						signed-in device and enter:
					</p>
					<p class="pair-inst"><a href={pairApproveUrl} target="_blank" rel="noopener">Approve in this browser</a> if it's signed in there.</p>
					<div class="pair-code">{pairFormatted}</div>
					{#if pairQrDataUrl}
						<div class="qr-frame">
							<img src={pairQrDataUrl} alt="Device pairing QR code" width="176" height="176" />
						</div>
					{/if}
					<p class="pair-waiting">Waiting for approval…</p>
				{/if}
				{#if pairError}
					<p class="err">{pairError}</p>
				{/if}
				<div class="pair-actions">
					<button type="button" class="mini-btn" onclick={startPairing} disabled={pairBusy}>
						New Code
					</button>
					<button
						type="button"
						class="mini-btn"
						onclick={() => {
							stopPolling();
							mode = 'main';
						}}
					>
						Back
					</button>
				</div>
			</div>
		{:else}
			<div class="key-box">
				<p class="pair-inst">
					Paste one of your API tokens (<code>pk_…</code>, from Account, Access on a signed-in
					device) to sign this browser in. It stays signed in until it goes a month unused.
				</p>
				<div class="key-row">
					<input
						type="password"
						class="text-input"
						placeholder="pk_..."
						bind:value={keyInput}
						onkeydown={(e) => e.key === 'Enter' && unlockWithKey()}
					/>
					<button
						type="button"
						class="primary-sm"
						disabled={keyBusy || !keyInput.trim()}
						onclick={unlockWithKey}
					>
						{keyBusy ? 'Checking…' : 'Sign In'}
					</button>
				</div>
				{#if keyError}
					<p class="err">{keyError}</p>
				{/if}
				<button type="button" class="subtle-toggle" onclick={() => (mode = 'main')}>
					← Back to sign-in options
				</button>
			</div>
		{/if}
	</div>
</div>

<style>
	.gate-shell {
		min-height: calc(100vh - 54px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 2rem 1rem;
	}
	.gate-card {
		width: min(440px, 100%);
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-md);
		padding: 1.75rem 1.6rem;
		box-shadow: 0 14px 36px rgba(0, 0, 0, 0.14);
	}
	.gate-badge {
		display: inline-block;
		font-family: var(--ui-font);
		font-size: 0.72rem;
		font-weight: 600;
		color: var(--mp-accent);
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-sm);
		padding: 0.15rem 0.45rem;
		margin-bottom: 0.65rem;
	}
	h1 {
		margin: 0 0 0.4rem;
		font-size: 1.35rem;
		font-weight: 700;
		color: var(--mp-text);
	}
	.gate-sub {
		margin: 0 0 1.25rem;
		font-size: 0.86rem;
		line-height: 1.5;
		color: var(--mp-text-muted);
	}
	.denied-box {
		background: color-mix(in srgb, var(--mp-red) 12%, transparent);
		border: 1px solid color-mix(in srgb, var(--mp-red) 45%, transparent);
		color: var(--mp-text);
		border-radius: var(--r-sm);
		padding: 0.7rem 0.85rem;
		font-size: 0.8rem;
		line-height: 1.45;
		margin-bottom: 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}
	.link-btn {
		align-self: flex-start;
		background: transparent;
		border: none;
		padding: 0;
		color: var(--mp-red);
		font-family: var(--ui-font);
		font-size: 0.76rem;
		cursor: pointer;
		text-decoration: underline;
	}
	.auth-stack {
		display: flex;
		flex-direction: column;
		gap: 0.65rem;
	}
	.oauth-btn {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.72rem 0.95rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-size: 0.88rem;
		font-weight: 600;
		text-decoration: none;
		cursor: pointer;
		transition: border-color 0.14s ease, background-color 0.14s ease;
	}
	.oauth-btn:hover {
		border-color: var(--mp-accent);
		background: var(--mp-bg-hover);
	}
	.oauth-btn.primary {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		border-color: var(--mp-btn-bg);
	}
	.oauth-btn.primary:hover {
		background: var(--mp-btn-hover);
		color: var(--mp-btn-hover-fg);
		border-color: var(--mp-btn-hover);
	}
	.oauth-glyph {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 26px;
		height: 26px;
		border-radius: var(--r-sm);
		background: color-mix(in srgb, currentColor 12%, transparent);
		font-family: var(--ui-font);
		font-size: 0.72rem;
		font-weight: 700;
		flex-shrink: 0;
	}
	.divider {
		display: flex;
		align-items: center;
		gap: 0.7rem;
		margin: 0.25rem 0;
		color: var(--mp-text-faint);
		font-family: var(--ui-font);
		font-size: 0.72rem;
	}
	.divider::before,
	.divider::after {
		content: '';
		flex: 1;
		height: 1px;
		background: var(--mp-border);
	}
	.subtle-toggle {
		margin-top: 0.35rem;
		background: transparent;
		border: none;
		color: var(--mp-text-muted);
		font-family: var(--ui-font);
		font-size: 0.76rem;
		cursor: pointer;
		text-align: center;
	}
	.subtle-toggle:hover {
		color: var(--mp-accent);
	}
	.pair-box,
	.key-box {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.85rem;
		text-align: center;
	}
	.pair-inst {
		margin: 0;
		font-size: 0.82rem;
		line-height: 1.45;
		color: var(--mp-text-muted);
	}
	.pair-code {
		font-family: var(--mono-font);
		font-size: 1.9rem;
		font-weight: 700;
		letter-spacing: 0.16em;
		color: var(--mp-accent);
		background: var(--mp-bg);
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-sm);
		padding: 0.5rem 1.2rem;
	}
	.qr-frame {
		padding: 0.55rem;
		background: #fcfcfa;
		border-radius: var(--r-md);
		border: 1px solid var(--mp-border);
		line-height: 0;
	}
	.pair-waiting {
		margin: 0;
		font-family: var(--ui-font);
		font-size: 0.76rem;
		color: var(--mp-cyan);
	}
	.pair-actions {
		display: flex;
		gap: 0.6rem;
	}
	.mini-btn {
		padding: 0.45rem 0.85rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.78rem;
		cursor: pointer;
	}
	.mini-btn:hover {
		border-color: var(--mp-accent);
		color: var(--mp-accent);
	}
	.key-row {
		width: 100%;
		display: flex;
		gap: 0.5rem;
	}
	.text-input {
		flex: 1;
		padding: 0.55rem 0.7rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.82rem;
	}
	.primary-sm {
		padding: 0.55rem 0.95rem;
		border-radius: var(--r-sm);
		border: none;
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		font-family: var(--ui-font);
		font-size: 0.8rem;
		font-weight: 600;
		cursor: pointer;
	}
	.primary-sm:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.err {
		margin: 0;
		font-size: 0.8rem;
		color: var(--mp-red);
	}
	.muted {
		color: var(--mp-text-muted);
		font-size: 0.84rem;
	}

	/* ---------------- Bloom ---------------- */
	.gate-shell {
		background: transparent;
	}
	.gate-card {
		border: none;
		border-radius: 32px;
		background: var(--card);
		padding: clamp(1.6rem, 4vw, 2.4rem);
		box-shadow: 0 30px 70px -45px rgba(42, 34, 51, 0.55);
	}
	.gate-badge {
		border: none;
		border-radius: 999px;
		background: var(--t2);
		color: var(--ink);
		transform: rotate(-2deg);
		font-family: var(--sans);
		letter-spacing: 0.02em;
	}
	h1 {
		font-family: var(--serif);
		font-weight: 400;
		font-size: clamp(2.2rem, 6vw, 2.9rem);
		line-height: 1;
		letter-spacing: -0.02em;
	}
	.oauth-btn {
		border: none;
		border-radius: 999px;
		background: var(--card-solid);
		padding: 0.75rem 1.1rem;
		font-family: var(--sans);
		font-weight: 600;
	}
	.oauth-btn:hover {
		background: var(--t2);
	}
	.oauth-btn.primary {
		background: var(--grad);
		color: #fff;
	}
	:global([data-theme='dark']) .oauth-btn.primary {
		color: #1a1320;
	}
	.oauth-btn.primary:hover {
		background: var(--grad);
		filter: brightness(1.06);
	}
	.oauth-glyph {
		border-radius: 999px;
	}
	.pair-code {
		border-radius: 18px;
		background: var(--t5);
	}
</style>
