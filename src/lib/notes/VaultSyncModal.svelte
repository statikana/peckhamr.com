<script lang="ts">
	import { NEW_NOTE_FOLDER_PRESETS, toVaultDisplayPath } from './organization';
	import type { SyncStatusInfo } from './NotesSidebar.svelte';

	export interface RecentEditRow {
		id: string;
		op: string;
		path: string;
		old_path: string;
		course: string;
		title: string;
		status: string;
		detail: string;
		created_at: number;
		applied_at: number;
	}

	interface Props {
		mode: 'closed' | 'sync' | 'new' | 'move';
		syncUnlocked: boolean;
		syncStatus: SyncStatusInfo | null;
		recentEdits: RecentEditRow[];
		currentNotePath: string;
		initialNewPrefix: string;
		busy: boolean;
		errorMsg: string;
		onClose: () => void;
		onUnlock: (key: string) => Promise<void>;
		onLock: () => void;
		onRefreshStatus: () => Promise<void>;
		onCreateNote: (path: string, title: string, tags: string) => Promise<void>;
		onMoveNote: (oldPath: string, newPath: string) => Promise<void>;
	}

	let {
		mode,
		syncUnlocked,
		syncStatus,
		recentEdits,
		currentNotePath,
		initialNewPrefix,
		busy,
		errorMsg,
		onClose,
		onUnlock,
		onLock,
		onRefreshStatus,
		onCreateNote,
		onMoveNote
	}: Props = $props();

	let keyInput = $state('');
	let newFolderPrefix = $state('quantum/notes/');
	let newFileName = $state('');
	let newTitle = $state('');
	let newTags = $state('');
	let moveTargetPath = $state('');

	$effect(() => {
		if (mode === 'new') {
			newFolderPrefix = initialNewPrefix || 'quantum/notes/';
			newFileName = '';
			newTitle = '';
			newTags = '';
		} else if (mode === 'move') {
			moveTargetPath = currentNotePath;
		} else if (mode === 'sync') {
			keyInput = '';
		}
	});

	function formatTime(ms: number): string {
		if (!ms) return '—';
		return new Date(ms).toLocaleString();
	}

	async function submitNewNote() {
		const cleanName = newFileName.trim().replace(/\.md$/i, '');
		if (!cleanName) return;
		const prefix = newFolderPrefix.endsWith('/') ? newFolderPrefix : `${newFolderPrefix}/`;
		await onCreateNote(`${prefix}${cleanName}.md`, newTitle.trim() || cleanName, newTags.trim());
	}

	async function submitMove() {
		const target = moveTargetPath.trim();
		if (!target || target === currentNotePath) return;
		const withMd = target.toLowerCase().endsWith('.md') ? target : `${target}.md`;
		await onMoveNote(currentNotePath, withMd);
	}
</script>

{#if mode !== 'closed'}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="modal-backdrop" onclick={onClose}>
		<div class="modal-card" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
			{#if mode === 'sync'}
				<div class="modal-head">
					<h2>Obsidian Vault Sync</h2>
					<button type="button" class="close-x" onclick={onClose}>×</button>
				</div>

				<div class="sync-summary-box">
					<div class="sync-kv">
						<span>Laptop Daemon</span>
						<strong>
							{syncStatus?.last_vault_sync_at
								? `${syncStatus.last_vault_hostname || 'ryan-nixos'} · ${formatTime(syncStatus.last_vault_sync_at)}`
								: 'Waiting for first heartbeat'}
						</strong>
					</div>
					<div class="sync-kv">
						<span>Vault Git Backup</span>
						<strong>
							{syncStatus?.last_git_commit
								? `statikana/obsidian @ ${syncStatus.last_git_commit}`
								: 'Configured on laptop timer'}
						</strong>
					</div>
					<div class="sync-kv">
						<span>Web → Vault Queue</span>
						<strong>{syncStatus?.pending_edits_count ?? 0} pending</strong>
					</div>
				</div>

				{#if !syncUnlocked}
					<p class="modal-desc">
						Sign in with any of your linked Google/GitHub accounts (shared with Cosmo Drive), or
						enter <code>NOTES_SYNC_KEY</code> to unlock editing and scan uploads synced back to
						<code>/home/ryan/obsidian/umich</code>.
					</p>
					<div class="field-row" style="margin-bottom: 0.65rem;">
						<a
							class="modal-primary-btn"
							style="text-decoration:none;text-align:center;flex:1;"
							href="/api/auth?action=login&provider=google&select=1&next=/notes"
						>
							Continue with Google
						</a>
						<a
							class="modal-btn"
							style="text-decoration:none;text-align:center;"
							href="/api/auth?action=login&provider=github&next=/notes"
						>
							GitHub
						</a>
					</div>
					<div class="field-row">
						<input
							type="password"
							class="modal-input"
							placeholder="or paste NOTES_SYNC_KEY / pk_..."
							bind:value={keyInput}
							onkeydown={(e) => e.key === 'Enter' && keyInput.trim() && onUnlock(keyInput.trim())}
						/>
						<button
							type="button"
							class="modal-primary-btn"
							disabled={busy || !keyInput.trim()}
							onclick={() => onUnlock(keyInput.trim())}
						>
							{busy ? 'Verifying...' : 'Unlock'}
						</button>
					</div>
				{:else}
					<div class="unlocked-banner">
						<span>Write-back mode unlocked on this browser. Edits sync to Obsidian within ~15s.</span>
						<div class="banner-btns">
							<button type="button" class="modal-btn" onclick={onRefreshStatus} disabled={busy}>
								Refresh
							</button>
							<button type="button" class="modal-btn danger" onclick={onLock}>Lock</button>
						</div>
					</div>

					<div class="edits-history">
						<h3>Recent Web → Vault Sync Queue</h3>
						{#if recentEdits.length === 0}
							<p class="empty-history">No web edits queued yet.</p>
						{:else}
							<div class="edits-list">
								{#each recentEdits.slice(0, 10) as ed}
									<div class="edit-row">
										<div class="edit-row-top">
											<span class="op-pill">{ed.op}</span>
											<code class="edit-path">{toVaultDisplayPath(ed.path)}</code>
											<span class="status-pill status-{ed.status}">{ed.status}</span>
										</div>
										{#if ed.detail}
											<div class="edit-detail">{ed.detail}</div>
										{/if}
									</div>
								{/each}
							</div>
						{/if}
					</div>
				{/if}

				{#if errorMsg}
					<div class="modal-error">{errorMsg}</div>
				{/if}
			{:else if mode === 'new'}
				<div class="modal-head">
					<h2>New Obsidian Vault Note</h2>
					<button type="button" class="close-x" onclick={onClose}>×</button>
				</div>
				<p class="modal-desc">
					Creates the note on <code>peckhamr.com/notes</code> and syncs it straight back to
					<code>/home/ryan/obsidian/umich</code>.
				</p>

				<label class="field-label">
					<span>Target Folder</span>
					<select class="modal-input" bind:value={newFolderPrefix}>
						{#each NEW_NOTE_FOLDER_PRESETS as preset}
							<option value={preset.prefix}>{preset.label} ({preset.prefix})</option>
						{/each}
					</select>
				</label>

				<label class="field-label">
					<span>Filename (.md added automatically)</span>
					<input
						type="text"
						class="modal-input"
						placeholder="e.g. Lecture 17 - Quantum Error Correction"
						bind:value={newFileName}
						onkeydown={(e) => e.key === 'Enter' && submitNewNote()}
					/>
				</label>

				<label class="field-label">
					<span>Title (optional)</span>
					<input
						type="text"
						class="modal-input"
						placeholder="Defaults to filename"
						bind:value={newTitle}
					/>
				</label>

				<label class="field-label">
					<span>Tags (comma-separated, optional)</span>
					<input
						type="text"
						class="modal-input"
						placeholder="e.g. quantum, lecture, exam"
						bind:value={newTags}
					/>
				</label>

				{#if errorMsg}
					<div class="modal-error">{errorMsg}</div>
				{/if}

				<div class="modal-foot">
					<button type="button" class="modal-btn" onclick={onClose}>Cancel</button>
					<button
						type="button"
						class="modal-primary-btn"
						disabled={busy || !newFileName.trim()}
						onclick={submitNewNote}
					>
						{busy ? 'Creating...' : 'Create & Sync to Vault'}
					</button>
				</div>
			{:else if mode === 'move'}
				<div class="modal-head">
					<h2>Move / Organize Note</h2>
					<button type="button" class="close-x" onclick={onClose}>×</button>
				</div>
				<p class="modal-desc">
					Moves <code>{toVaultDisplayPath(currentNotePath)}</code> both online and inside your local
					Obsidian vault.
				</p>

				<div class="preset-chips">
					{#each NEW_NOTE_FOLDER_PRESETS.slice(0, 12) as preset}
						{@const baseName = currentNotePath.split('/').pop() || 'note.md'}
						<button
							type="button"
							class="preset-chip"
							onclick={() => (moveTargetPath = `${preset.prefix}${baseName}`)}
						>
							{preset.prefix}
						</button>
					{/each}
				</div>

				<label class="field-label">
					<span>Destination Path (relative to classes/ or vault root)</span>
					<input
						type="text"
						class="modal-input"
						bind:value={moveTargetPath}
						onkeydown={(e) => e.key === 'Enter' && submitMove()}
					/>
				</label>

				{#if errorMsg}
					<div class="modal-error">{errorMsg}</div>
				{/if}

				<div class="modal-foot">
					<button type="button" class="modal-btn" onclick={onClose}>Cancel</button>
					<button
						type="button"
						class="modal-primary-btn"
						disabled={busy || !moveTargetPath.trim() || moveTargetPath.trim() === currentNotePath}
						onclick={submitMove}
					>
						{busy ? 'Moving...' : 'Move & Sync to Vault'}
					</button>
				</div>
			{/if}
		</div>
	</div>
{/if}

<style>
	.modal-backdrop {
		position: fixed;
		inset: 0;
		z-index: 100;
		background: rgba(12, 12, 16, 0.55);
		backdrop-filter: blur(3px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 1rem;
	}

	.modal-card {
		width: min(540px, 100%);
		max-height: 85vh;
		overflow-y: auto;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-strong);
		border-radius: 7px;
		padding: 1rem 1.15rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		box-shadow: 0 20px 48px rgba(0, 0, 0, 0.35);
	}

	.modal-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		border-bottom: 1px solid var(--mp-border);
		padding-bottom: 0.55rem;
	}

	.modal-head h2 {
		margin: 0;
		font-size: 1.02rem;
		color: var(--mp-text);
	}

	.close-x {
		background: transparent;
		border: none;
		color: var(--mp-text-muted);
		font-size: 1.3rem;
		line-height: 1;
		cursor: pointer;
	}

	.modal-desc {
		margin: 0;
		font-size: 0.82rem;
		line-height: 1.45;
		color: var(--mp-text-muted);
	}

	.sync-summary-box {
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		border-radius: 5px;
		padding: 0.6rem 0.75rem;
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}

	.sync-kv {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem;
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.73rem;
	}
	.sync-kv span {
		color: var(--mp-text-muted);
	}
	.sync-kv strong {
		color: var(--mp-text);
		text-align: right;
	}

	.field-row {
		display: flex;
		gap: 0.45rem;
	}

	.field-label {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.72rem;
		color: var(--mp-text-muted);
	}

	.modal-input {
		width: 100%;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border-strong);
		border-radius: 4px;
		padding: 0.42rem 0.6rem;
		color: var(--mp-text);
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.8rem;
		outline: none;
	}
	.modal-input:focus {
		border-color: var(--mp-accent);
	}

	.modal-btn {
		background: var(--mp-bg);
		border: 1px solid var(--mp-border-strong);
		color: var(--mp-text-body);
		padding: 0.35rem 0.7rem;
		border-radius: 4px;
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.75rem;
		cursor: pointer;
	}
	.modal-btn:hover {
		border-color: var(--mp-red);
		color: var(--mp-red);
	}
	.modal-btn.danger {
		color: var(--mp-red);
	}

	.modal-primary-btn {
		background: var(--mp-btn-bg);
		border: 1px solid transparent;
		color: var(--mp-btn-fg);
		padding: 0.38rem 0.8rem;
		border-radius: 4px;
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.76rem;
		font-weight: 600;
		cursor: pointer;
		white-space: nowrap;
	}
	.modal-primary-btn:disabled {
		opacity: 0.55;
		cursor: not-allowed;
	}

	.unlocked-banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		flex-wrap: wrap;
		padding: 0.5rem 0.65rem;
		background: var(--mp-bg-subtle);
		border: 1px solid var(--mp-green);
		border-radius: 4px;
		font-size: 0.78rem;
		color: var(--mp-text);
	}

	.banner-btns {
		display: flex;
		gap: 0.35rem;
	}

	.edits-history h3 {
		margin: 0 0 0.4rem;
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.74rem;
		color: var(--mp-text-muted);
		text-transform: uppercase;
	}

	.empty-history {
		margin: 0;
		font-size: 0.78rem;
		color: var(--mp-text-faint);
	}

	.edits-list {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		max-height: 220px;
		overflow-y: auto;
	}

	.edit-row {
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		border-radius: 4px;
		padding: 0.4rem 0.55rem;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}

	.edit-row-top {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.71rem;
	}

	.op-pill {
		background: var(--mp-bg-subtle);
		color: var(--mp-cyan);
		padding: 0.05rem 0.3rem;
		border-radius: 3px;
		text-transform: uppercase;
		font-size: 0.64rem;
	}

	.edit-path {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--mp-text);
	}

	.status-pill {
		font-size: 0.65rem;
		padding: 0.05rem 0.32rem;
		border-radius: 3px;
		font-weight: 600;
	}
	.status-pill.status-applied {
		color: var(--mp-green);
		border: 1px solid var(--mp-green);
	}
	.status-pill.status-pending {
		color: var(--mp-yellow);
		border: 1px solid var(--mp-yellow);
	}
	.status-pill.status-conflict,
	.status-pill.status-failed {
		color: var(--mp-red);
		border: 1px solid var(--mp-red);
	}

	.edit-detail {
		font-size: 0.7rem;
		color: var(--mp-text-muted);
	}

	.preset-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.28rem;
	}

	.preset-chip {
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		border-radius: 3px;
		padding: 0.14rem 0.4rem;
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.68rem;
		color: var(--mp-text-muted);
		cursor: pointer;
	}
	.preset-chip:hover {
		border-color: var(--mp-cyan);
		color: var(--mp-cyan);
	}

	.modal-error {
		padding: 0.45rem 0.6rem;
		background: rgba(255, 97, 136, 0.12);
		border: 1px solid var(--mp-red);
		border-radius: 4px;
		color: var(--mp-red);
		font-size: 0.78rem;
	}

	.modal-foot {
		display: flex;
		justify-content: flex-end;
		gap: 0.45rem;
		padding-top: 0.35rem;
		border-top: 1px solid var(--mp-border);
	}
</style>
