<script lang="ts">
	import { onDestroy } from 'svelte';
	import { appUrl } from '../apps';
	import DriveAuthGate from '../cosmo/DriveAuthGate.svelte';

	export interface NoteUploadRow {
		id: string;
		filename: string;
		mime_type: string;
		course_hint: string;
		auto_route: number;
		note_text: string;
		has_voice: boolean;
		size_bytes: number;
		status: string;
		routed_to: string;
		badge: string;
		summary: string;
		created_at: number;
		synced_at: number;
	}

	interface Props {
		open: boolean;
		isOwner: boolean;
		syncKey?: string;
		onClose: () => void;
		onOpenRoutedNote: (path: string) => void;
		onAuthenticated: () => void | Promise<void>;
	}

	let {
		open,
		isOwner,
		syncKey = '',
		onClose,
		onOpenRoutedNote,
		onAuthenticated
	}: Props = $props();

	let uploads = $state<NoteUploadRow[]>([]);
	let courseHint = $state('auto');
	let autoRoute = $state(true);
	let noteCaption = $state('');
	let voiceBlob = $state<Blob | null>(null);
	let isRecordingVoice = $state(false);
	let voiceSeconds = $state(0);
	let uploading = $state(false);
	let uploadProgress = $state('');
	let statusMsg = $state('');
	let dragActive = $state(false);
	let deviceOnline = $state(false);
	let deviceName = $state('ryan-nixos');

	let fileInputEl = $state<HTMLInputElement | undefined>();
	let cameraInputEl = $state<HTMLInputElement | undefined>();
	let mediaRecorder: MediaRecorder | null = null;
	let speechRec: any = null;
	let voiceTimer: ReturnType<typeof setInterval> | null = null;
	let pollTimer: ReturnType<typeof setInterval> | null = null;
	let voiceChunks: BlobPart[] = [];

	function authHeaders(): Record<string, string> {
		return syncKey.trim() ? { 'X-Notes-Sync-Key': syncKey.trim() } : {};
	}

	function stopPoll() {
		if (pollTimer) {
			clearInterval(pollTimer);
			pollTimer = null;
		}
	}

	onDestroy(() => {
		stopPoll();
		if (voiceTimer) clearInterval(voiceTimer);
	});

	async function loadUploads() {
		if (!isOwner) return;
		try {
			const [uRes, dRes] = await Promise.all([
				fetch(appUrl('notes', '/api?action=uploads'), {
					headers: authHeaders(),
					cache: 'no-store'
				}),
				fetch(appUrl('cosmo', '/api?action=device_status'), { cache: 'no-store' })
			]);
			if (uRes.ok) {
				const uData = (await uRes.json()) as { ok?: boolean; uploads?: NoteUploadRow[] };
				if (uData.ok) uploads = uData.uploads || [];
			}
			if (dRes.ok) {
				const dData = (await dRes.json()) as {
					ok?: boolean;
					device?: { online?: boolean; hostname?: string };
				};
				if (dData.ok && dData.device) {
					deviceOnline = Boolean(dData.device.online);
					deviceName = dData.device.hostname || 'ryan-nixos';
				}
			}
		} catch {}
	}

	$effect(() => {
		stopPoll();
		if (open && isOwner) {
			void loadUploads();
			pollTimer = setInterval(() => void loadUploads(), 5000);
		}
	});

	async function toggleVoiceHint() {
		if (isRecordingVoice) {
			if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
			if (speechRec) {
				try {
					speechRec.stop();
				} catch {}
			}
			if (voiceTimer) {
				clearInterval(voiceTimer);
				voiceTimer = null;
			}
			isRecordingVoice = false;
			return;
		}

		try {
			const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
			voiceChunks = [];
			voiceBlob = null;
			voiceSeconds = 0;

			mediaRecorder = new MediaRecorder(stream, { audioBitsPerSecond: 16000 });
			mediaRecorder.ondataavailable = (e) => {
				if (e.data && e.data.size > 0) voiceChunks.push(e.data);
			};
			mediaRecorder.onstop = () => {
				stream.getTracks().forEach((t) => t.stop());
				if (voiceChunks.length > 0) {
					voiceBlob = new Blob(voiceChunks, { type: mediaRecorder?.mimeType || 'audio/webm' });
					statusMsg = `Voice memo attached (${voiceSeconds}s)`;
				}
			};
			mediaRecorder.start(250);
			isRecordingVoice = true;
			voiceTimer = setInterval(() => {
				voiceSeconds += 1;
				if (voiceSeconds >= 25 && isRecordingVoice) void toggleVoiceHint();
			}, 1000);

			const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
			if (SR) {
				try {
					speechRec = new SR();
					speechRec.continuous = true;
					speechRec.interimResults = true;
					speechRec.lang = 'en-US';
					const base = noteCaption ? `${noteCaption} ` : '';
					speechRec.onresult = (event: any) => {
						let t = '';
						for (let i = 0; i < event.results.length; i++) t += event.results[i][0].transcript;
						if (t.trim()) noteCaption = `${base}${t.trim()}`.trim();
					};
					speechRec.start();
				} catch {}
			}
		} catch (e: any) {
			statusMsg = `Mic error: ${e?.message || e}`;
			isRecordingVoice = false;
		}
	}

	async function compressImageIfNeeded(file: File): Promise<File> {
		const isImage = file.type.startsWith('image/') && !file.type.includes('svg');
		if (!isImage) return file;
		return new Promise((resolve) => {
			const url = URL.createObjectURL(file);
			const img = new Image();
			img.onload = () => {
				URL.revokeObjectURL(url);
				const maxDim = 2200;
				let w = img.naturalWidth || img.width;
				let h = img.naturalHeight || img.height;
				if (w > maxDim || h > maxDim) {
					const s = maxDim / Math.max(w, h);
					w = Math.round(w * s);
					h = Math.round(h * s);
				}
				const canvas = document.createElement('canvas');
				canvas.width = w;
				canvas.height = h;
				const ctx = canvas.getContext('2d');
				if (!ctx) return resolve(file);
				ctx.drawImage(img, 0, 0, w, h);
				canvas.toBlob(
					(blob) => {
						if (!blob) return resolve(file);
						const cleanName = file.name.replace(/\.(heic|heif|png|webp)$/i, '.jpg');
						resolve(new File([blob], cleanName, { type: 'image/jpeg' }));
					},
					'image/jpeg',
					0.88
				);
			};
			img.onerror = () => {
				URL.revokeObjectURL(url);
				resolve(file);
			};
			img.src = url;
		});
	}

	async function handleFiles(fileList: FileList | null) {
		if (!fileList || fileList.length === 0) return;
		uploading = true;
		statusMsg = '';
		const files = Array.from(fileList);
		try {
			for (let i = 0; i < files.length; i++) {
				const raw = files[i];
				uploadProgress = `Uploading ${i + 1}/${files.length}: ${raw.name}`;
				const prepared = await compressImageIfNeeded(raw);
				const form = new FormData();
				form.append('file', prepared, prepared.name);
				form.append('course_hint', courseHint);
				form.append('auto_route', autoRoute ? '1' : '0');
				form.append('note_text', noteCaption.trim());
				if (voiceBlob) {
					form.append('voice', voiceBlob, 'voice_hint.webm');
				}
				const res = await fetch(appUrl('notes', '/api'), {
					method: 'POST',
					headers: authHeaders(),
					body: form
				});
				const out = (await res.json()) as { ok?: boolean; error?: string };
				if (!out.ok) throw new Error(out.error || 'Upload failed');
			}
			noteCaption = '';
			voiceBlob = null;
			statusMsg = `Queued ${files.length} note upload(s) for ${deviceName}`;
			await loadUploads();
		} catch (e: any) {
			statusMsg = `Error: ${e?.message || e}`;
		} finally {
			uploading = false;
			uploadProgress = '';
			if (fileInputEl) fileInputEl.value = '';
			if (cameraInputEl) cameraInputEl.value = '';
		}
	}

	async function deleteUpload(id: string) {
		await fetch(appUrl('notes', '/api'), {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', ...authHeaders() },
			body: JSON.stringify({ action: 'delete_upload', id })
		});
		await loadUploads();
	}

	function fmtBytes(b: number): string {
		if (!b) return '0 B';
		if (b < 1024) return `${b} B`;
		if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`;
		return `${(b / 1024 ** 2).toFixed(2)} MB`;
	}

	function fmtAgo(ts: number): string {
		if (!ts) return '';
		const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
		if (s < 60) return `${s}s ago`;
		if (s < 3600) return `${Math.floor(s / 60)}m ago`;
		if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
		return new Date(ts).toLocaleDateString();
	}
</script>

{#if open}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="backdrop" onclick={onClose}>
		<div class="dialog" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
			<div class="head">
				<div class="head-l">
					<h2>Upload Handwritten Notes & Scans</h2>
					{#if isOwner}
						<span class="pc-pill" class:online={deviceOnline}>
							<span class="dot"></span>
							{deviceName}: {deviceOnline ? 'GPU router online' : 'queued until online'}
						</span>
					{/if}
				</div>
				<button type="button" class="xbtn" onclick={onClose}>×</button>
			</div>

			{#if !isOwner}
				<div class="gate-wrap">
					<DriveAuthGate nextPath="/notes?upload=1" {onAuthenticated} />
				</div>
			{:else}
				<div class="body">
					<!-- Dropzone & Camera -->
					<div
						class="dropzone"
						class:active={dragActive}
						role="region"
						aria-label="Handwritten note upload dropzone"
						ondragover={(e) => {
							e.preventDefault();
							dragActive = true;
						}}
						ondragleave={() => (dragActive = false)}
						ondrop={(e) => {
							e.preventDefault();
							dragActive = false;
							void handleFiles(e.dataTransfer?.files || null);
						}}
					>
						<p class="dz-title">Snap whiteboard / handwritten pages or drop PDFs</p>
						<p class="dz-sub">
							Stored in R2 & automatically transcribed to Obsidian LaTeX when {deviceName} is online.
						</p>
						<div class="dz-btns">
							<button type="button" class="btn-primary" disabled={uploading} onclick={() => cameraInputEl?.click()}>
								📷 Take Photo
							</button>
							<button type="button" class="btn-sec" disabled={uploading} onclick={() => fileInputEl?.click()}>
								Choose Files / Scans
							</button>
						</div>
						<input
							bind:this={cameraInputEl}
							type="file"
							accept="image/*"
							capture="environment"
							hidden
							onchange={(e) => handleFiles((e.currentTarget as HTMLInputElement).files)}
						/>
						<input
							bind:this={fileInputEl}
							type="file"
							multiple
							accept="image/*,.pdf,.md,.txt"
							hidden
							onchange={(e) => handleFiles((e.currentTarget as HTMLInputElement).files)}
						/>
					</div>

					<!-- Routing Options & Optional Voice Hint -->
					<div class="opts">
						<div class="opt-row">
							<label>
								<span>Course hint</span>
								<select bind:value={courseHint}>
									<option value="auto">Auto-detect (VLM)</option>
									<option value="quantum">EECS 498 · Quantum</option>
									<option value="physics">PHYSICS 240 · E&amp;M</option>
									<option value="stats">STATS 412 · Stats</option>
									<option value="german">GERMAN 375</option>
									<option value="eecs280">EECS 280</option>
								</select>
							</label>
							<label class="chk">
								<input type="checkbox" bind:checked={autoRoute} />
								<span>Auto-transcribe &amp; route to Obsidian</span>
							</label>
						</div>

						<div class="caption-row">
							<input
								type="text"
								class="cap-input"
								placeholder="Optional caption or lecture date hint (e.g. 'Lecture 12 Gauss Law')…"
								bind:value={noteCaption}
							/>
							<button
								type="button"
								class="btn-voice"
								class:rec={isRecordingVoice}
								onclick={toggleVoiceHint}
							>
								{#if isRecordingVoice}
									■ Stop ({voiceSeconds}s)
								{:else if voiceBlob}
									🎙 Attached ✓
								{:else}
									🎙 Voice Hint
								{/if}
							</button>
						</div>
					</div>

					{#if uploading && uploadProgress}
						<div class="status info">{uploadProgress}</div>
					{:else if statusMsg}
						<div class="status">{statusMsg}</div>
					{/if}

					<!-- Recent Queue -->
					<div class="queue-section">
						<div class="q-head">
							<span>Note Upload Queue ({uploads.length})</span>
							<button type="button" class="mini-link" onclick={loadUploads}>Refresh</button>
						</div>
						{#if uploads.length === 0}
							<div class="q-empty">No uploaded handwritten notes yet.</div>
						{:else}
							<div class="q-list">
								{#each uploads as u (u.id)}
									<div class="q-item">
										<div class="q-main">
											<div class="q-top">
												<strong>{u.filename}</strong>
												<span class="st-pill st-{u.status}">{u.status}</span>
												{#if u.badge}<span class="badge-pill">{u.badge}</span>{/if}
												{#if u.has_voice}<span class="badge-pill">🎙 voice</span>{/if}
											</div>
											<div class="q-meta">
												<span>{fmtBytes(u.size_bytes)}</span>
												<span>·</span>
												<span>course: {u.course_hint}</span>
												<span>·</span>
												<span>{fmtAgo(u.created_at)}</span>
											</div>
											{#if u.summary}
												<div class="q-summary">{u.summary}</div>
											{/if}
										</div>
										<div class="q-acts">
											{#if u.routed_to}
												<button
													type="button"
													class="mini-btn accent"
													onclick={() => {
														onOpenRoutedNote(u.routed_to);
														onClose();
													}}
												>
													Open Note →
												</button>
											{/if}
											<a
												class="mini-btn"
												href={appUrl('notes', `/api?action=download_upload&id=${encodeURIComponent(u.id)}`)}
												target="_blank"
											>
												View
											</a>
											<button type="button" class="mini-btn danger" onclick={() => deleteUpload(u.id)}>
												×
											</button>
										</div>
									</div>
								{/each}
							</div>
						{/if}
					</div>
				</div>
			{/if}
		</div>
	</div>
{/if}

<style>
	.backdrop {
		position: fixed;
		inset: 0;
		z-index: 150;
		background: rgba(12, 11, 14, 0.58);
		backdrop-filter: blur(4px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 1rem;
	}
	.dialog {
		width: min(640px, 100%);
		max-height: 88vh;
		display: flex;
		flex-direction: column;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-md);
		overflow: hidden;
		color: var(--mp-text);
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.85rem 1.1rem;
		border-bottom: 1px solid var(--mp-border);
	}
	.head-l {
		display: flex;
		align-items: center;
		gap: 0.65rem;
		flex-wrap: wrap;
	}
	.head h2 {
		margin: 0;
		font-size: 1rem;
		font-weight: 700;
	}
	.pc-pill {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		font-family: var(--ui-font);
		font-size: 0.7rem;
		padding: 0.14rem 0.48rem;
		border-radius: 99px;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		color: var(--mp-text-muted);
	}
	.pc-pill.online {
		color: var(--mp-green);
		border-color: color-mix(in srgb, var(--mp-green) 45%, transparent);
	}
	.dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: currentColor;
	}
	.xbtn {
		background: transparent;
		border: none;
		color: var(--mp-text-muted);
		font-size: 1.35rem;
		cursor: pointer;
	}
	.gate-wrap {
		overflow-y: auto;
	}
	.body {
		padding: 1rem 1.1rem;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 0.85rem;
	}
	.dropzone {
		border: 1.5px dashed var(--mp-border-strong);
		border-radius: var(--r-md);
		padding: 1.15rem 1rem;
		text-align: center;
		background: var(--mp-bg);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.45rem;
	}
	.dropzone.active {
		border-color: var(--mp-accent);
		background: color-mix(in srgb, var(--mp-accent) 8%, var(--mp-bg));
	}
	.dz-title {
		margin: 0;
		font-size: 0.92rem;
		font-weight: 600;
	}
	.dz-sub {
		margin: 0;
		font-size: 0.78rem;
		color: var(--mp-text-muted);
	}
	.dz-btns {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
		justify-content: center;
		margin-top: 0.3rem;
	}
	.btn-primary {
		padding: 0.5rem 0.95rem;
		border-radius: var(--r-sm);
		border: none;
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		font-family: var(--ui-font);
		font-size: 0.8rem;
		font-weight: 700;
		cursor: pointer;
	}
	.btn-sec {
		padding: 0.5rem 0.9rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.8rem;
		cursor: pointer;
	}
	.opts {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		padding: 0.75rem;
		border-radius: var(--r-sm);
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
	}
	.opt-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		flex-wrap: wrap;
		font-size: 0.8rem;
	}
	.opt-row label {
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		color: var(--mp-text-muted);
	}
	.opt-row select {
		padding: 0.3rem 0.5rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.76rem;
	}
	.chk {
		cursor: pointer;
	}
	.caption-row {
		display: flex;
		gap: 0.45rem;
	}
	.cap-input {
		flex: 1;
		padding: 0.45rem 0.65rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font-size: 0.82rem;
	}
	.btn-voice {
		padding: 0.45rem 0.75rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.75rem;
		cursor: pointer;
		flex-shrink: 0;
	}
	.btn-voice.rec {
		border-color: var(--mp-red);
		color: var(--mp-red);
	}
	.status {
		padding: 0.45rem 0.7rem;
		border-radius: var(--r-sm);
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		font-family: var(--ui-font);
		font-size: 0.76rem;
		color: var(--mp-green);
	}
	.status.info {
		color: var(--mp-cyan);
	}
	.queue-section {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}
	.q-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		font-family: var(--ui-font);
		font-size: 0.75rem;
		color: var(--mp-text-muted);
	}
	.mini-link {
		background: transparent;
		border: none;
		color: var(--mp-cyan);
		font-family: var(--ui-font);
		font-size: 0.74rem;
		cursor: pointer;
	}
	.q-empty {
		font-size: 0.8rem;
		color: var(--mp-text-faint);
		padding: 0.6rem 0;
	}
	.q-list {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	.q-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.6rem;
		flex-wrap: wrap;
		padding: 0.55rem 0.7rem;
		border-radius: var(--r-sm);
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
	}
	.q-main {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		min-width: 0;
		flex: 1;
	}
	.q-top {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex-wrap: wrap;
		font-size: 0.84rem;
	}
	.q-meta {
		font-family: var(--ui-font);
		font-size: 0.7rem;
		color: var(--mp-text-faint);
		display: flex;
		gap: 0.3rem;
	}
	.q-summary {
		font-size: 0.76rem;
		color: var(--mp-text-muted);
	}
	.st-pill,
	.badge-pill {
		font-family: var(--ui-font);
		font-size: 0.66rem;
		padding: 0.08rem 0.38rem;
		border-radius: 6px;
		background: var(--mp-bg-subtle);
		color: var(--mp-text-muted);
	}
	.st-queued {
		color: var(--mp-yellow);
	}
	.st-routed,
	.st-synced {
		color: var(--mp-green);
	}
	.st-error {
		color: var(--mp-red);
	}
	.q-acts {
		display: flex;
		gap: 0.3rem;
		flex-shrink: 0;
	}
	.mini-btn {
		padding: 0.25rem 0.55rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.72rem;
		text-decoration: none;
		cursor: pointer;
	}
	.mini-btn.accent {
		border-color: var(--mp-accent);
		color: var(--mp-accent);
	}
	.mini-btn.danger:hover {
		color: var(--mp-red);
		border-color: var(--mp-red);
	}
</style>
