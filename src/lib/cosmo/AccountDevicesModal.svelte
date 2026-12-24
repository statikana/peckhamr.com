<script lang="ts">
	interface IdentityRow {
		provider: string;
		provider_id: string;
		email: string;
		display_name: string;
		linked_at: number;
	}
	interface SessionRow {
		token_prefix: string;
		id_hash: string;
		device_label: string;
		created_at: number;
		last_seen_at: number;
		expires_at: number;
		is_current: boolean;
	}
	interface TokenRow {
		id: string;
		name: string;
		prefix: string;
		scopes: string;
		created_at: number;
		last_used_at: number;
	}

	interface Props {
		open: boolean;
		initialTab?: 'pair' | 'accounts' | 'devices';
		initialPairCode?: string;
		onClose: () => void;
		onSignedOut: () => void | Promise<void>;
	}

	let {
		open,
		initialTab = 'pair',
		initialPairCode = '',
		onClose,
		onSignedOut
	}: Props = $props();

	let tab = $state<'pair' | 'accounts' | 'devices'>('pair');
	let loading = $state(false);
	let identities = $state<IdentityRow[]>([]);
	let sessions = $state<SessionRow[]>([]);
	let apiTokens = $state<TokenRow[]>([]);
	let msg = $state('');
	let err = $state('');

	let pairInput = $state('');
	let newEmail = $state('');
	let newEmailLabel = $state('');
	let newTokenName = $state('');
	let mintedToken = $state('');

	async function loadAccountData() {
		loading = true;
		err = '';
		try {
			const res = await fetch('/api/auth?action=me&include_devices=1', { cache: 'no-store' });
			const data = (await res.json()) as {
				ok?: boolean;
				identities?: IdentityRow[];
				sessions?: SessionRow[];
				apiTokens?: TokenRow[];
			};
			if (data.ok) {
				identities = data.identities || [];
				sessions = data.sessions || [];
				apiTokens = data.apiTokens || [];
			}
		} catch (e: any) {
			err = e?.message || 'Failed to load account info';
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		if (open) {
			tab = initialTab;
			pairInput = initialPairCode || '';
			msg = '';
			err = '';
			mintedToken = '';
			void loadAccountData();
		}
	});

	async function approvePair() {
		const clean = pairInput.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
		if (clean.length < 6) {
			err = 'Enter the 6-character pairing code shown on the other device.';
			return;
		}
		err = '';
		msg = '';
		const res = await fetch('/api/auth', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'pair_approve', code: clean })
		});
		const data = (await res.json()) as { ok?: boolean; error?: string; device_label?: string };
		if (!data.ok) {
			err = data.error || 'Could not approve pairing code';
			return;
		}
		pairInput = '';
		msg = `Approved ${data.device_label || 'device'}! It is now signed in for 90 days.`;
		await loadAccountData();
	}

	async function addEmail() {
		if (!newEmail.trim()) return;
		err = '';
		msg = '';
		const res = await fetch('/api/auth', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				action: 'add_email',
				email: newEmail.trim(),
				label: newEmailLabel.trim()
			})
		});
		const data = (await res.json()) as { ok?: boolean; error?: string; identities?: IdentityRow[] };
		if (!data.ok) {
			err = data.error || 'Failed to link email';
			return;
		}
		identities = data.identities || identities;
		msg = `Linked ${newEmail.trim()} to your shared Drive & Notes account.`;
		newEmail = '';
		newEmailLabel = '';
	}

	async function removeIdent(provider: string, providerId: string) {
		err = '';
		msg = '';
		const res = await fetch('/api/auth', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'remove_identity', provider, provider_id: providerId })
		});
		const data = (await res.json()) as { ok?: boolean; error?: string; identities?: IdentityRow[] };
		if (!data.ok) {
			err = data.error || 'Could not remove identity';
			return;
		}
		identities = data.identities || identities;
	}

	async function revokeSess(idHash: string) {
		const res = await fetch('/api/auth', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'revoke_session', id_hash: idHash })
		});
		const data = (await res.json()) as { ok?: boolean; sessions?: SessionRow[] };
		if (data.ok) sessions = data.sessions || [];
	}

	async function mintApiToken() {
		if (!newTokenName.trim()) return;
		err = '';
		const res = await fetch('/api/auth', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'create_token', name: newTokenName.trim() })
		});
		const data = (await res.json()) as {
			ok?: boolean;
			error?: string;
			created?: { token: string };
			apiTokens?: TokenRow[];
		};
		if (!data.ok) {
			err = data.error || 'Failed to create token';
			return;
		}
		mintedToken = data.created?.token || '';
		apiTokens = data.apiTokens || apiTokens;
		newTokenName = '';
	}

	async function deleteApiToken(id: string) {
		const res = await fetch('/api/auth', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'revoke_token', id })
		});
		const data = (await res.json()) as { ok?: boolean; apiTokens?: TokenRow[] };
		if (data.ok) apiTokens = data.apiTokens || [];
	}

	async function signOut() {
		await fetch('/api/auth', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'logout' })
		});
		onClose();
		await onSignedOut();
	}

	function fmtDate(ts: number): string {
		if (!ts) return 'never';
		return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
	}
</script>

{#if open}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="backdrop" onclick={onClose}>
		<div class="modal" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
			<div class="mhead">
				<h2>Accounts & Devices</h2>
				<button type="button" class="xbtn" onclick={onClose}>×</button>
			</div>

			<div class="tabs">
				<button type="button" class:active={tab === 'pair'} onclick={() => (tab = 'pair')}>
					Pair Device
				</button>
				<button type="button" class:active={tab === 'accounts'} onclick={() => (tab = 'accounts')}>
					Linked Google Accounts
				</button>
				<button type="button" class:active={tab === 'devices'} onclick={() => (tab = 'devices')}>
					Sessions & Tokens
				</button>
			</div>

			{#if msg}<div class="banner ok">{msg}</div>{/if}
			{#if err}<div class="banner err">{err}</div>{/if}

			<div class="mbody">
				{#if tab === 'pair'}
					<p class="desc">
						Sign in another laptop, tablet, or phone with a pairing code.
						On the new device, open <code>/cosmo</code> → <em>Pair with Phone / Laptop</em>, then
						enter its 6-character code here:
					</p>
					<div class="row">
						<input
							type="text"
							class="inp code-inp"
							placeholder="K7M-4PX"
							maxlength="8"
							bind:value={pairInput}
							onkeydown={(e) => e.key === 'Enter' && approvePair()}
						/>
						<button type="button" class="btn-primary" onclick={approvePair}>Approve Device</button>
					</div>
				{:else if tab === 'accounts'}
					<p class="desc">
						Every Google email or GitHub account listed below signs straight into your
						<strong>one unified Cosmo Drive & Notes account</strong>.
					</p>
					<div class="row">
						<input
							type="email"
							class="inp"
							placeholder="another.account@gmail.com"
							bind:value={newEmail}
							onkeydown={(e) => e.key === 'Enter' && addEmail()}
						/>
						<input
							type="text"
							class="inp sm"
							placeholder="Label (optional)"
							bind:value={newEmailLabel}
							onkeydown={(e) => e.key === 'Enter' && addEmail()}
						/>
						<button type="button" class="btn-primary" onclick={addEmail}>Add</button>
					</div>

					<div class="list">
						{#if loading && identities.length === 0}
							<div class="empty">Loading linked accounts…</div>
						{:else}
							{#each identities as id}
								<div class="item">
									<div class="item-main">
										<span class="pill">{id.provider}</span>
										<strong>{id.email || id.display_name || id.provider_id}</strong>
										{#if id.display_name && id.email && id.display_name !== id.email}
											<span class="muted">({id.display_name})</span>
										{/if}
									</div>
									<button
										type="button"
										class="btn-danger-sm"
										onclick={() => removeIdent(id.provider, id.provider_id)}
									>
										Remove
									</button>
								</div>
							{/each}
						{/if}
					</div>
				{:else}
					<h3>Active Signed-In Devices</h3>
					<div class="list">
						{#each sessions as s}
							<div class="item">
								<div class="item-main">
									<strong>{s.device_label}</strong>
									{#if s.is_current}<span class="pill ok">this device</span>{/if}
									<span class="muted">last seen {fmtDate(s.last_seen_at)}</span>
								</div>
								{#if !s.is_current}
									<button type="button" class="btn-danger-sm" onclick={() => revokeSess(s.id_hash)}>
										Revoke
									</button>
								{/if}
							</div>
						{/each}
					</div>

					<h3 style="margin-top: 1rem;">Device API Tokens (CLI / Shortcuts)</h3>
					<div class="row">
						<input
							type="text"
							class="inp"
							placeholder="e.g. iPhone Shortcut or ThinkPad CLI"
							bind:value={newTokenName}
							onkeydown={(e) => e.key === 'Enter' && mintApiToken()}
						/>
						<button type="button" class="btn-primary" onclick={mintApiToken}>Create Token</button>
					</div>
					{#if mintedToken}
						<div class="minted">
							<span>Copy now (shown once):</span>
							<code>{mintedToken}</code>
						</div>
					{/if}
					<div class="list">
						{#each apiTokens as t}
							<div class="item">
								<div class="item-main">
									<strong>{t.name}</strong>
									<code class="muted">{t.prefix}…</code>
									<span class="muted">{t.scopes === 'runner' ? 'only runs jobs, ' : ''}used {fmtDate(t.last_used_at)}</span>
								</div>
								<button type="button" class="btn-danger-sm" onclick={() => deleteApiToken(t.id)}>
									Revoke
								</button>
							</div>
						{/each}
					</div>
				{/if}
			</div>

			<div class="mfoot">
				<button type="button" class="btn-danger-sm" onclick={signOut}>Sign Out This Device</button>
				<button type="button" class="btn-ghost" onclick={onClose}>Done</button>
			</div>
		</div>
	</div>
{/if}

<style>
	.backdrop {
		position: fixed;
		inset: 0;
		z-index: 150;
		background: rgba(12, 11, 14, 0.56);
		backdrop-filter: blur(4px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 1rem;
	}
	.modal {
		width: min(560px, 100%);
		max-height: 86vh;
		display: flex;
		flex-direction: column;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-md);
		overflow: hidden;
		color: var(--mp-text);
	}
	.mhead {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0.85rem 1.1rem;
		border-bottom: 1px solid var(--mp-border);
	}
	.mhead h2 {
		margin: 0;
		font-size: 1rem;
		font-weight: 700;
	}
	.xbtn {
		background: transparent;
		border: none;
		color: var(--mp-text-muted);
		font-size: 1.35rem;
		cursor: pointer;
	}
	.tabs {
		display: flex;
		border-bottom: 1px solid var(--mp-border);
		background: var(--mp-bg);
	}
	.tabs button {
		flex: 1;
		padding: 0.6rem 0.5rem;
		background: transparent;
		border: none;
		border-bottom: 2px solid transparent;
		color: var(--mp-text-muted);
		font-family: var(--ui-font);
		font-size: 0.76rem;
		font-weight: 600;
		cursor: pointer;
	}
	.tabs button.active {
		color: var(--mp-accent);
		border-bottom-color: var(--mp-accent);
	}
	.banner {
		margin: 0.75rem 1.1rem 0;
		padding: 0.55rem 0.75rem;
		border-radius: var(--r-sm);
		font-size: 0.8rem;
	}
	.banner.ok {
		background: color-mix(in srgb, var(--mp-green) 14%, transparent);
		border: 1px solid color-mix(in srgb, var(--mp-green) 45%, transparent);
		color: var(--mp-green);
	}
	.banner.err {
		background: color-mix(in srgb, var(--mp-red) 14%, transparent);
		border: 1px solid color-mix(in srgb, var(--mp-red) 45%, transparent);
		color: var(--mp-red);
	}
	.mbody {
		padding: 1rem 1.1rem;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	h3 {
		margin: 0;
		font-family: var(--ui-font);
		font-size: 0.78rem;
		color: var(--mp-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.desc {
		margin: 0;
		font-size: 0.84rem;
		line-height: 1.48;
		color: var(--mp-text-muted);
	}
	.row {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.inp {
		flex: 1;
		min-width: 140px;
		padding: 0.5rem 0.7rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.82rem;
	}
	.inp.sm {
		flex: 0.6;
		min-width: 110px;
	}
	.code-inp {
		font-size: 1.1rem;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		font-weight: 700;
	}
	.btn-primary {
		padding: 0.5rem 0.9rem;
		border-radius: var(--r-sm);
		border: none;
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		font-family: var(--ui-font);
		font-size: 0.8rem;
		font-weight: 600;
		cursor: pointer;
	}
	.btn-ghost {
		padding: 0.45rem 0.85rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.78rem;
		cursor: pointer;
	}
	.btn-danger-sm {
		padding: 0.3rem 0.6rem;
		border-radius: var(--r-sm);
		border: 1px solid color-mix(in srgb, var(--mp-red) 45%, transparent);
		background: transparent;
		color: var(--mp-red);
		font-family: var(--ui-font);
		font-size: 0.72rem;
		cursor: pointer;
	}
	.btn-danger-sm:hover {
		background: color-mix(in srgb, var(--mp-red) 14%, transparent);
	}
	.list {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	.item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.6rem;
		padding: 0.5rem 0.7rem;
		border-radius: var(--r-sm);
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		font-size: 0.8rem;
	}
	.item-main {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		flex-wrap: wrap;
		min-width: 0;
	}
	.pill {
		font-family: var(--ui-font);
		font-size: 0.68rem;
		padding: 0.1rem 0.4rem;
		border-radius: 6px;
		background: var(--mp-bg-subtle);
		border: 1px solid var(--mp-border-strong);
		color: var(--mp-text-muted);
	}
	.pill.ok {
		color: var(--mp-green);
		border-color: color-mix(in srgb, var(--mp-green) 50%, transparent);
	}
	.muted {
		color: var(--mp-text-faint);
		font-size: 0.74rem;
	}
	.empty {
		font-size: 0.82rem;
		color: var(--mp-text-faint);
		padding: 0.5rem 0;
	}
	.minted {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		padding: 0.6rem 0.75rem;
		border-radius: var(--r-sm);
		background: color-mix(in srgb, var(--mp-yellow) 12%, transparent);
		border: 1px solid color-mix(in srgb, var(--mp-yellow) 45%, transparent);
		font-size: 0.78rem;
	}
	.minted code {
		font-family: var(--mono-font);
		word-break: break-all;
		color: var(--mp-text);
		user-select: all;
	}
	.mfoot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0.7rem 1.1rem;
		border-top: 1px solid var(--mp-border);
		background: var(--mp-bg);
	}
</style>
