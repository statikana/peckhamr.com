<script lang="ts">
	import { appUrl } from '../../apps';
	import { buildStatelessShareUrl, encodeShareablePlan } from '../planShare.ts';
	import type { ShareablePlanPayload, SharedPlanRecord } from '../types.ts';

	let {
		open = $bindable(false),
		currentPlan,
		apiPath,
		onImportCloudPlan
	}: {
		open: boolean;
		currentPlan: ShareablePlanPayload;
		apiPath: (path: string) => string;
		onImportCloudPlan: (plan: ShareablePlanPayload, label: string) => void;
	} = $props();

	let activeTab = $state<'link' | 'short' | 'cloud'>('link');
	let planTitle = $state('');
	let statelessUrl = $state('');
	let shortUrl = $state('');
	let copiedMsg = $state('');
	let busy = $state(false);
	let errorMsg = $state('');

	let cloudChecked = $state(false);
	let signedIn = $state(false);
	let cloudUser = $state<{ id: string; username: string; provider: string } | null>(null);
	let cloudPlan = $state<SharedPlanRecord | null>(null);

	$effect(() => {
		if (!open) return;
		errorMsg = '';
		copiedMsg = '';
		planTitle = currentPlan.title || `${currentPlan.program.toUpperCase()} Course Plan`;
		void generateStatelessLink();
		void checkCloudStatus();
	});

	async function generateStatelessLink() {
		try {
			const token = await encodeShareablePlan({
				...currentPlan,
				title: planTitle || currentPlan.title
			});
			const base =
				typeof window !== 'undefined'
					? `${window.location.origin}${window.location.pathname}`
					: 'https://peckhamr.com/courses';
			statelessUrl = buildStatelessShareUrl(base, token);
		} catch (err) {
			errorMsg = err instanceof Error ? err.message : 'Failed to encode share URL';
		}
	}

	async function checkCloudStatus() {
		try {
			const res = await fetch(apiPath('/api/plans'), { cache: 'no-store' });
			if (res.ok) {
				const data = (await res.json()) as {
					signed_in?: boolean;
					user?: { id: string; username: string; provider: string } | null;
					cloud_plan?: SharedPlanRecord | null;
				};
				signedIn = Boolean(data.signed_in);
				cloudUser = data.user ?? null;
				cloudPlan = data.cloud_plan ?? null;
			}
		} catch {
			// graceful offline fallback
		} finally {
			cloudChecked = true;
		}
	}

	async function copyText(text: string, label: string) {
		try {
			await navigator.clipboard.writeText(text);
			copiedMsg = label;
			setTimeout(() => (copiedMsg = ''), 2400);
		} catch {
			errorMsg = 'Clipboard access denied — copy the URL directly from the box.';
		}
	}

	async function createShortSnapshot() {
		busy = true;
		errorMsg = '';
		shortUrl = '';
		try {
			const res = await fetch(apiPath('/api/plans'), {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'snapshot',
					title: planTitle.trim() || 'Shared Course Plan',
					plan: { ...currentPlan, title: planTitle.trim() || currentPlan.title }
				})
			});
			const data = (await res.json()) as { ok?: boolean; snapshot?: SharedPlanRecord; detail?: string };
			if (!res.ok || !data.ok || !data.snapshot) {
				throw new Error(data.detail || `Snapshot failed (${res.status})`);
			}
			const origin = typeof window !== 'undefined' ? window.location.origin : 'https://peckhamr.com';
			shortUrl = `${origin}/courses?share=${data.snapshot.id}`;
		} catch (err) {
			errorMsg = err instanceof Error ? err.message : 'Could not create short link';
		} finally {
			busy = false;
		}
	}

	async function pushToCloud() {
		busy = true;
		errorMsg = '';
		try {
			const res = await fetch(apiPath('/api/plans'), {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'sync',
					title: planTitle.trim() || 'My Course Plan',
					plan: { ...currentPlan, title: planTitle.trim() || currentPlan.title }
				})
			});
			const data = (await res.json()) as { ok?: boolean; cloud_plan?: SharedPlanRecord; detail?: string };
			if (!res.ok || !data.ok || !data.cloud_plan) {
				throw new Error(data.detail || `Sync failed (${res.status})`);
			}
			cloudPlan = data.cloud_plan;
			copiedMsg = 'Synced local plan to cloud.';
			setTimeout(() => (copiedMsg = ''), 2600);
		} catch (err) {
			errorMsg = err instanceof Error ? err.message : 'Cloud sync failed';
		} finally {
			busy = false;
		}
	}

	async function deleteCloudCopy() {
		busy = true;
		errorMsg = '';
		try {
			const res = await fetch(apiPath('/api/plans'), { method: 'DELETE' });
			if (!res.ok) throw new Error(`Delete failed (${res.status})`);
			cloudPlan = null;
			copiedMsg = 'Deleted cloud copy (local workspace kept).';
			setTimeout(() => (copiedMsg = ''), 2600);
		} catch (err) {
			errorMsg = err instanceof Error ? err.message : 'Delete failed';
		} finally {
			busy = false;
		}
	}
</script>

{#if open}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<div class="share-backdrop" onclick={() => (open = false)}>
		<div
			class="share-dialog"
			role="dialog"
			tabindex="-1"
			aria-modal="true"
			aria-label="Share or sync course plan"
			onclick={(e) => e.stopPropagation()}
		>
			<div class="share-header">
				<div>
					<h3>Share &amp; Sync Course Plan</h3>
					<p class="privacy-note">
						Local-only by default. Transcript PDFs, grades, and student headers are strictly stripped and never shared.
					</p>
				</div>
				<button type="button" class="close-btn" onclick={() => (open = false)}>✕</button>
			</div>

			<div class="share-tabs">
				<button type="button" class="stab" class:active={activeTab === 'link'} onclick={() => (activeTab = 'link')}>
					Instant Link (Zero Server)
				</button>
				<button type="button" class="stab" class:active={activeTab === 'short'} onclick={() => (activeTab = 'short')}>
					Short Share Link
				</button>
				<button type="button" class="stab" class:active={activeTab === 'cloud'} onclick={() => (activeTab = 'cloud')}>
					Cloud Sync (Optional)
				</button>
			</div>

			<div class="share-body">
				<label class="field-label">
					<span>Plan Label</span>
					<input
						type="text"
						class="text-input"
						bind:value={planTitle}
						oninput={() => void generateStatelessLink()}
						placeholder="e.g. CE Quantum 4-Year Plan"
					/>
				</label>

				<div class="plan-summary mono">
					<span>{currentPlan.program.toUpperCase()}</span>
					{#if currentPlan.track}<span>· {currentPlan.track}</span>{/if}
					{#if currentPlan.secondary}<span>· +{currentPlan.secondary.key}</span>{/if}
					<span>· {currentPlan.completed.length} done</span>
					<span>· {currentPlan.in_progress.length} IP</span>
					{#if currentPlan.roadmap?.length}
						<span>· {currentPlan.roadmap.reduce((a, r) => a + r.courses.length, 0)} planned</span>
					{/if}
				</div>

				{#if activeTab === 'link'}
					<p class="tab-desc">
						Your entire plan is compressed directly into the URL <code>#plan=</code> fragment — nothing is sent to any database.
						Anyone opening this link gets a non-destructive preview before choosing whether to import it.
					</p>
					<div class="url-row">
						<input type="text" class="url-box mono" readonly value={statelessUrl} />
						<button
							type="button"
							class="share-btn primary"
							disabled={!statelessUrl}
							onclick={() => copyText(statelessUrl, 'Copied instant link to clipboard!')}
						>
							Copy Link
						</button>
					</div>
				{:else if activeTab === 'short'}
					<p class="tab-desc">
						Creates a read-only short URL (<code>/courses?share=…</code>) stored in Cloudflare D1 — no login required,
						and strictly stripped to course codes + roadmap terms only.
					</p>
					<button
						type="button"
						class="share-btn primary"
						disabled={busy}
						onclick={createShortSnapshot}
					>
						{busy ? 'Creating…' : 'Create Read-Only Short Link'}
					</button>
					{#if shortUrl}
						<div class="url-row">
							<input type="text" class="url-box mono" readonly value={shortUrl} />
							<button
								type="button"
								class="share-btn"
								onclick={() => copyText(shortUrl, 'Copied short link!')}
							>
								Copy
							</button>
						</div>
					{/if}
				{:else}
					{#if !cloudChecked}
						<p class="tab-desc">Checking optional sign-in status…</p>
					{:else if !signedIn}
						<p class="tab-desc">
							Optional cross-device sync uses your existing Google or GitHub session on peckhamr.com.
							You never need an account to use `/courses` or share links.
						</p>
						<div class="auth-row">
							<a class="share-btn" href={appUrl('magic', '/api/auth?action=login&provider=google')}>
								Sign in with Google
							</a>
							<a class="share-btn" href={appUrl('magic', '/api/auth?action=login&provider=github')}>
								Sign in with GitHub
							</a>
						</div>
					{:else}
						<p class="tab-desc">
							Signed in as <strong>{cloudUser?.username}</strong> ({cloudUser?.provider}).
							{#if cloudPlan}
								Last cloud save: <span class="mono">{new Date(cloudPlan.updated_at).toLocaleString()}</span> ({cloudPlan.title}).
							{:else}
								No plan saved in the cloud yet.
							{/if}
						</p>
						<div class="auth-row">
							<button type="button" class="share-btn primary" disabled={busy} onclick={pushToCloud}>
								{busy ? 'Syncing…' : '↑ Push Local → Cloud'}
							</button>
							{#if cloudPlan}
								<button
									type="button"
									class="share-btn"
									disabled={busy}
									onclick={() => {
										onImportCloudPlan(cloudPlan!.plan, cloudPlan!.title);
										open = false;
									}}
								>
									↓ Pull Cloud → Local
								</button>
								<button type="button" class="share-btn danger" disabled={busy} onclick={deleteCloudCopy}>
									Delete Cloud Copy
								</button>
							{/if}
						</div>
					{/if}
				{/if}

				{#if copiedMsg}
					<div class="share-msg ok">{copiedMsg}</div>
				{/if}
				{#if errorMsg}
					<div class="share-msg err">{errorMsg}</div>
				{/if}
			</div>
		</div>
	</div>
{/if}

<style>
	.share-backdrop {
		position: fixed;
		inset: 0;
		z-index: 120;
		background: rgba(12, 13, 18, 0.55);
		backdrop-filter: blur(4px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 1rem;
	}

	.share-dialog {
		width: min(560px, 100%);
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-strong);
		border-radius: 9px;
		box-shadow: 0 22px 54px rgba(0, 0, 0, 0.34);
		overflow: hidden;
	}

	.share-header {
		padding: 0.9rem 1.05rem;
		border-bottom: 1px solid var(--mp-border);
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 0.75rem;
	}

	.share-header h3 {
		margin: 0 0 0.2rem;
		font-size: 1rem;
		color: var(--mp-text);
	}

	.privacy-note {
		margin: 0;
		font-size: 0.75rem;
		color: var(--mp-text-muted);
	}

	.close-btn {
		border: none;
		background: transparent;
		color: var(--mp-text-muted);
		font-size: 0.95rem;
		cursor: pointer;
	}

	.share-tabs {
		display: flex;
		border-bottom: 1px solid var(--mp-border);
		background: var(--mp-bg-subtle);
	}

	.stab {
		flex: 1;
		border: none;
		border-bottom: 2px solid transparent;
		background: transparent;
		color: var(--mp-text-muted);
		padding: 0.55rem 0.5rem;
		font-size: 0.78rem;
		font-weight: 600;
		cursor: pointer;
	}

	.stab.active {
		color: var(--mp-cyan);
		border-bottom-color: var(--mp-cyan);
		background: var(--mp-bg-elevated);
	}

	.share-body {
		padding: 1rem 1.05rem 1.15rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.field-label {
		display: flex;
		flex-direction: column;
		gap: 0.28rem;
		font-size: 0.76rem;
		font-weight: 600;
		color: var(--mp-text-muted);
	}

	.text-input,
	.url-box {
		width: 100%;
		box-sizing: border-box;
		padding: 0.48rem 0.65rem;
		border-radius: 5px;
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-size: 0.8rem;
	}

	.plan-summary {
		display: flex;
		flex-wrap: wrap;
		gap: 0.38rem;
		font-size: 0.72rem;
		color: var(--mp-text-muted);
		padding: 0.4rem 0.6rem;
		border-radius: 5px;
		background: var(--mp-bg-subtle);
	}

	.tab-desc {
		margin: 0;
		font-size: 0.8rem;
		color: var(--mp-text-muted);
		line-height: 1.45;
	}

	.url-row,
	.auth-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: center;
	}

	.url-row .url-box {
		flex: 1;
		min-width: 0;
	}

	.share-btn {
		padding: 0.45rem 0.78rem;
		border-radius: 5px;
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-subtle);
		color: var(--mp-text);
		font-size: 0.78rem;
		font-weight: 600;
		text-decoration: none;
		cursor: pointer;
	}

	.share-btn.primary {
		background: var(--mp-cyan);
		border-color: var(--mp-cyan);
		color: #0f172a;
	}

	.share-btn.danger {
		border-color: var(--mp-red);
		color: var(--mp-red);
	}

	.share-msg {
		font-size: 0.78rem;
		padding: 0.45rem 0.65rem;
		border-radius: 5px;
	}

	.share-msg.ok {
		background: color-mix(in srgb, var(--mp-green) 14%, var(--mp-bg-subtle));
		color: var(--mp-green);
	}

	.share-msg.err {
		background: color-mix(in srgb, var(--mp-red) 14%, var(--mp-bg-subtle));
		color: var(--mp-red);
	}

	.mono {
		font-family: var(--mono-font, ui-monospace, monospace);
	}
</style>
