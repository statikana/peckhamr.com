<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { appUrl } from '../../lib/apps';
	import DriveAuthGate from '../../lib/cosmo/DriveAuthGate.svelte';
	import SiteBar from '../../lib/bloom/SiteBar.svelte';
	import AccountDevicesModal from '../../lib/cosmo/AccountDevicesModal.svelte';
	import ConvertModal from '../../lib/cosmo/ConvertModal.svelte';
	import UploadLinkModal from '../../lib/cosmo/UploadLinkModal.svelte';
	import PushToggle from '../../lib/cosmo/PushToggle.svelte';
	import { mediaKindOf } from '../../lib/studio/convertFile';
	import { extractSearchText, indexSourceFor, isSlowSource, type TextSource } from '../../lib/studio/extractText';

	interface DriveFolder {
		id: string;
		parent_id: string;
		name: string;
		color: string;
		starred: number;
		trashed_at: number;
		created_at: number;
		updated_at: number;
		share_token?: string;
	}

	interface DriveFile {
		id: string;
		folder_id: string;
		name: string;
		mime_type: string;
		size_bytes: number;
		starred: number;
		description: string;
		source_device: string;
		trashed_at: number;
		created_at: number;
		updated_at: number;
		share_token?: string;
		/** Search results only: text around the hit inside OCR / PDF / transcript text. */
		match_snippet?: string;
		text_source?: string;
	}

	interface ShareRow {
		token: string;
		target_type: string;
		target_id: string;
		label: string;
		expires_at: number;
		download_count: number;
		created_at: number;
	}

	interface UploadLinkRow {
		token: string;
		folder_id: string;
		folder_name: string;
		label: string;
		max_files: number;
		max_file_bytes: number;
		expires_at: number;
		files_used: number;
		in_progress: number;
		bytes_uploaded: number;
		status: 'active' | 'expired' | 'full';
	}

	interface DeviceInfo {
		online: boolean;
		last_heartbeat: number;
		tunnel_url: string;
		gpu_status: string;
		hostname: string;
		shared_clipboard?: string;
		clipboard_source?: string;
		clipboard_updated_at?: number;
	}

	let authChecked = $state(false);
	let isOwner = $state(false);
	let authUser = $state<{ id: string; username: string; email: string; avatarUrl: string } | null>(null);
	let oauthConfigured = $state({ google: true, github: true });

	let view = $state<'drive' | 'recent' | 'starred' | 'shares' | 'trash'>('drive');
	let currentFolderId = $state('');
	let breadcrumbs = $state<Array<{ id: string; name: string }>>([]);
	/** Active share link of the folder being viewed ('' if none). */
	let folderShareToken = $state('');
	let folders = $state<DriveFolder[]>([]);
	let files = $state<DriveFile[]>([]);
	let allFolders = $state<Array<{ id: string; parent_id: string; name: string }>>([]);
	let sharesList = $state<ShareRow[]>([]);
	let uploadLinks = $state<UploadLinkRow[]>([]);
	/** Folder for the upload-link dialog ('' = My Drive), or null when closed. */
	let uploadLinkFolder = $state<string | null>(null);
	let storage = $state({ used_bytes: 0, file_count: 0, folder_count: 0, trash_count: 0, quota_bytes: 10 * 1024 ** 3 });
	let device = $state<DeviceInfo>({
		online: false,
		last_heartbeat: 0,
		tunnel_url: '',
		gpu_status: '',
		hostname: 'ryan-nixos',
		shared_clipboard: ''
	});

	let layout = $state<'grid' | 'list'>('grid');
	let sortBy = $state<'updated' | 'name' | 'size'>('updated');
	let searchQuery = $state('');
	/** The folder being viewed, when inside one (the last breadcrumb). */
	const currentCrumb = $derived(view === 'drive' && !searchQuery.trim() ? breadcrumbs.at(-1) : undefined);
	let loading = $state(false);
	let uploading = $state(false);
	let uploadStatus = $state('');
	let dragActive = $state(false);
	let toast = $state('');
	let toastKind = $state<'ok' | 'err' | 'info'>('info');
	let theme = $state<'light' | 'dark'>('light');
	// Phones: bottom tabs, list-only layout, one ⋯ action sheet per item.
	let isMobile = $state(false);
	let menuItem = $state<
		{ type: 'file'; item: DriveFile } | { type: 'folder'; item: DriveFolder } | null
	>(null);
	let sheet = $state<'' | 'new' | 'clip'>('');
	const effectiveLayout = $derived(isMobile ? 'list' : layout);

	// Desktop ⋯ opens an anchored popover; phones get the bottom sheet.
	let menuAnchor = $state<{ top: number; right: number; up: boolean } | null>(null);

	function openMenu(e: MouseEvent, item: NonNullable<typeof menuItem>) {
		if (isMobile) {
			menuAnchor = null;
		} else {
			const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
			const up = r.bottom + 200 > window.innerHeight;
			menuAnchor = {
				top: up ? r.top - 4 : r.bottom + 4,
				right: Math.max(8, window.innerWidth - r.right),
				up
			};
		}
		menuItem = item;
	}

	/**
	 * Runs a menu action, then closes the menu. The action must start first: the menu's
	 * `{@const m = menuItem}` is derived, so clearing menuItem before the callback reads
	 * `m.type` / `m.item` makes it throw and the action silently never happens.
	 */
	function fromMenu(fn: () => unknown) {
		try {
			void Promise.resolve(fn()).catch((err) => showToast(`Failed: ${err instanceof Error ? err.message : err}`, 'err'));
		} finally {
			menuItem = null;
		}
	}

	// Clipboard
	let clipboardText = $state('');
	let clipboardDirty = $state(false);

	// Modals
	let accountsModalOpen = $state(false);
	let accountsModalTab = $state<'pair' | 'accounts' | 'devices'>('pair');
	let incomingPairCode = $state('');

	let previewFile = $state<DriveFile | null>(null);
	let previewText = $state('');
	let previewLoading = $state(false);

	let shareTarget = $state<{ type: 'file' | 'folder'; id: string; name: string; existingToken?: string } | null>(null);
	let shareExpiryHours = $state(0);
	let shareCreatedUrl = $state('');
	let shareBusy = $state(false);

	let moveTarget = $state<{ type: 'file' | 'folder'; id: string; name: string; currentParent: string } | null>(null);
	let moveDestFolderId = $state('');

	let renameTarget = $state<{ type: 'file' | 'folder'; id: string; name: string } | null>(null);
	let renameInput = $state('');

	let convertTarget = $state<DriveFile | null>(null);
	const canConvert = (f: DriveFile) => mediaKindOf(f.mime_type, f.name) !== null;
	// Studio also handles PDFs (split, render to images, OCR).
	const canEditInMedia = (f: DriveFile) =>
		canConvert(f) || f.mime_type === 'application/pdf' || /\.pdf$/i.test(f.name);
	// ---- Search inside media: text is extracted in the browser and stored per file ----
	interface IndexItem {
		id: string;
		name: string;
		mime_type: string;
		size_bytes: number;
		source: TextSource;
	}
	let unindexed = $state<IndexItem[]>([]);
	let indexIncludeAv = $state(false);
	let indexQueue = $state<IndexItem[]>([]);
	let indexRunning = $state(false);
	let indexStop = false;
	let indexDone = $state(0);
	let indexFailed = $state(0);
	let indexCurrent = $state('');
	let indexLabel = $state('');
	// Files that failed this session (e.g. HEIC outside Safari) aren't retried until reload.
	const indexSkip = new Set<string>();

	const unindexedFast = $derived(unindexed.filter((u) => !isSlowSource(u.source) && !indexSkip.has(u.id)));
	const unindexedSlow = $derived(unindexed.filter((u) => isSlowSource(u.source) && !indexSkip.has(u.id)));
	// With only recordings left, the button transcribes them instead of sitting at "0".
	const indexBatch = $derived(
		unindexedFast.length ? (indexIncludeAv ? [...unindexedFast, ...unindexedSlow] : unindexedFast) : unindexedSlow
	);
	const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
	const indexButtonLabel = $derived(
		unindexedFast.length ? `Index ${plural(indexBatch.length, 'file')}` : `Transcribe ${plural(indexBatch.length, 'recording')}`
	);
	const unindexedSummary = $derived(
		[
			unindexedFast.length ? plural(unindexedFast.length, 'image/PDF', 'images/PDFs') : '',
			unindexedSlow.length ? plural(unindexedSlow.length, 'recording') : ''
		]
			.filter(Boolean)
			.join(' and ')
	);

	function toIndexItem(f: { id: string; name: string; mime_type: string; size_bytes: number }): IndexItem | null {
		const source = indexSourceFor(f.mime_type, f.name);
		return source ? { id: f.id, name: f.name, mime_type: f.mime_type, size_bytes: f.size_bytes, source } : null;
	}

	async function loadUnindexed() {
		if (!isOwner) return;
		try {
			const res = await fetch('/cosmo/api?action=unindexed', { cache: 'no-store' });
			const data = (await res.json()) as { ok?: boolean; files?: DriveFile[] };
			if (data.ok) {
				unindexed = (data.files || []).map(toIndexItem).filter((x): x is IndexItem => x !== null);
			}
		} catch {}
	}

	async function saveFileText(id: string, source: TextSource, text: string) {
		const res = await fetch('/cosmo/api', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'set_file_text', id, source, text })
		});
		const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
		if (!data.ok) throw new Error(data.error || 'Could not save text');
	}

	function enqueueIndex(items: IndexItem[]) {
		const queued = new Set(indexQueue.map((q) => q.id));
		for (const it of items) if (!queued.has(it.id) && it.id !== indexCurrent) indexQueue.push(it);
		if (!indexRunning) void runIndexQueue();
	}

	function indexAllPending() {
		enqueueIndex(indexBatch);
	}

	async function runIndexQueue() {
		indexRunning = true;
		indexStop = false;
		indexDone = 0;
		indexFailed = 0;
		try {
			while (indexQueue.length && !indexStop) {
				const it = indexQueue.shift()!;
				indexCurrent = it.id;
				indexLabel = `${it.name}: downloading...`;
				try {
					const res = await fetch(`/cosmo/api?action=download&id=${encodeURIComponent(it.id)}`);
					if (!res.ok) throw new Error(`download failed (${res.status})`);
					const file = new File([await res.blob()], it.name, { type: it.mime_type });
					const text = await extractSearchText(file, it.source, (pct, label) => {
						indexLabel = `${it.name}: ${label}`;
					});
					await saveFileText(it.id, it.source, text);
					unindexed = unindexed.filter((u) => u.id !== it.id);
					indexDone++;
				} catch {
					indexSkip.add(it.id);
					indexFailed++;
				}
			}
		} finally {
			indexQueue = [];
			indexRunning = false;
			indexCurrent = '';
			indexLabel = '';
		}
		if (indexDone || indexFailed) {
			showToast(
				`Made ${plural(indexDone, 'file')} searchable${indexFailed ? `; ${indexFailed} could not be read` : ''}`,
				indexFailed && !indexDone ? 'err' : 'ok'
			);
			if (searchQuery.trim()) void loadDrive(true);
		}
	}

	/** Splits a snippet into plain / highlighted runs for the current query. */
	function highlightParts(raw: string, q: string): Array<{ t: string; hit: boolean }> {
		const needle = q.trim().toLowerCase();
		// The server cuts a fixed window, so drop the partial words at either end (never the hit itself).
		let snippet = raw;
		const at = raw.toLowerCase().indexOf(needle);
		if (raw.length >= 150 && at > 20) snippet = snippet.replace(/^\S*\s+/, '');
		if (raw.length >= 150 && at >= 0 && at + needle.length < raw.length - 20) snippet = snippet.replace(/\s+\S*$/, '');
		if (!needle) return [{ t: snippet, hit: false }];
		const parts: Array<{ t: string; hit: boolean }> = [];
		const lower = snippet.toLowerCase();
		let i = 0;
		for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, i)) {
			if (at > i) parts.push({ t: snippet.slice(i, at), hit: false });
			parts.push({ t: snippet.slice(at, at + needle.length), hit: true });
			i = at + needle.length;
		}
		if (i < snippet.length) parts.push({ t: snippet.slice(i), hit: false });
		return parts;
	}

	const mediaHref = (f: DriveFile) =>
		`/studio/?cosmo=${encodeURIComponent(f.id)}${f.folder_id ? `&folder=${encodeURIComponent(f.folder_id)}` : ''}`;

	function openConvert(file: DriveFile) {
		previewFile = null;
		convertTarget = file;
	}

	async function onConverted(name: string) {
		showToast(`Saved "${name}"`, 'ok');
		await loadDrive(true);
		void loadUnindexed();
	}

	let newFolderModalOpen = $state(false);
	let newFolderName = $state('');

	let fileInputEl = $state<HTMLInputElement | undefined>();
	let searchDebounce: ReturnType<typeof setTimeout> | null = null;

	function showToast(msg: string, kind: 'ok' | 'err' | 'info' = 'info') {
		toast = msg;
		toastKind = kind;
		setTimeout(() => {
			if (toast === msg) toast = '';
		}, 3500);
	}

	function applyTheme(next: 'light' | 'dark') {
		theme = next === 'dark' ? 'dark' : 'light';
		if (typeof document !== 'undefined') {
			document.documentElement.setAttribute('data-theme', theme);
		}
		try {
			localStorage.setItem('peckhamr-theme', theme);
		} catch {}
		window.dispatchEvent(new CustomEvent('peckhamr:theme-change', { detail: theme }));
	}

	function toggleTheme() {
		applyTheme(theme === 'light' ? 'dark' : 'light');
	}

	async function checkAuth() {
		try {
			const res = await fetch('/api/auth?action=me', { cache: 'no-store' });
			const data = (await res.json()) as any;
			isOwner = Boolean(data.isOwner);
			authUser = data.user || null;
			oauthConfigured = data.oauthConfigured || { google: true, github: true };
		} catch {
			isOwner = false;
			authUser = null;
		} finally {
			authChecked = true;
		}
	}

	async function loadDrive(silent = false) {
		if (!isOwner) return;
		if (!silent) loading = true;
		try {
			if (view === 'shares') {
				const res = await fetch('/cosmo/api?action=shares', { cache: 'no-store' });
				const data = (await res.json()) as { ok?: boolean; shares?: ShareRow[]; upload_links?: UploadLinkRow[] };
				if (data.ok) {
					sharesList = data.shares || [];
					uploadLinks = data.upload_links || [];
				}
				return;
			}
			const params = new URLSearchParams({
				action: 'list',
				view,
				sort: sortBy
			});
			if (view === 'drive' && currentFolderId) params.set('folder_id', currentFolderId);
			if (searchQuery.trim()) params.set('q', searchQuery.trim());

			const res = await fetch(`/cosmo/api?${params}`, { cache: 'no-store' });
			if (res.status === 401 || res.status === 403) {
				isOwner = false;
				return;
			}
			const data = (await res.json()) as any;
			if (data.ok) {
				breadcrumbs = data.breadcrumbs || [];
				folderShareToken = data.folder_share_token || '';
				folders = data.folders || [];
				files = data.files || [];
				allFolders = data.all_folders || [];
				if (data.storage) storage = data.storage;
				if (data.device) {
					device = data.device;
					if (!clipboardDirty && typeof data.device.shared_clipboard === 'string') {
						clipboardText = data.device.shared_clipboard;
					}
				}
			}
		} catch {
			if (!silent) showToast('Failed to load drive', 'err');
		} finally {
			if (!silent) loading = false;
		}
	}

	async function afterAuthChange() {
		await checkAuth();
		if (isOwner) {
			await loadDrive();
		}
	}

	onMount(() => {
		try {
			const saved = localStorage.getItem('peckhamr-theme');
			theme = saved === 'dark' ? 'dark' : 'light';
		} catch {}
		const urlPair = page.url.searchParams.get('pair');
		if (urlPair) {
			incomingPairCode = urlPair.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
		}
		void (async () => {
			await checkAuth();
			const urlFolder = page.url.searchParams.get('folder');
			if (urlFolder) currentFolderId = urlFolder;
			if (isOwner) {
				await loadDrive();
				void loadUnindexed();
				// ?file=<id> (from Ctrl+K search): open that file's preview once its folder has loaded.
				const urlFile = page.url.searchParams.get('file');
				const hit = urlFile ? files.find((f) => f.id === urlFile) : undefined;
				if (hit) void openPreview(hit);
			}
		})();

		const mq = window.matchMedia('(max-width: 820px)');
		const syncMobile = () => (isMobile = mq.matches);
		syncMobile();
		mq.addEventListener('change', syncMobile);

		document.addEventListener('paste', onPaste);

		const poll = setInterval(() => {
			if (isOwner && !uploading) void loadDrive(true);
		}, 12000);
		return () => {
			clearInterval(poll);
			mq.removeEventListener('change', syncMobile);
			document.removeEventListener('paste', onPaste);
		};
	});

	// ---- Image paste: Ctrl/⌘+V anywhere, or "Paste image" (async Clipboard API) ----
	const canReadClipboard =
		typeof navigator !== 'undefined' && typeof navigator.clipboard?.read === 'function';

	/** Clipboard images arrive as "image.png"; give them a sortable, unique name. */
	function pastedFile(blob: Blob, originalName = ''): File {
		const generic = !originalName || /^image\.(png|jpe?g|gif|webp|bmp)$/i.test(originalName);
		if (!generic && blob instanceof File) return blob;
		const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/\+.*$/, '');
		const d = new Date();
		const p = (n: number) => String(n).padStart(2, '0');
		const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
		return new File([blob], `Pasted ${stamp}.${ext}`, { type: blob.type });
	}

	function isEditableTarget(t: EventTarget | null): boolean {
		const el = t as HTMLElement | null;
		return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
	}

	function onPaste(e: ClipboardEvent) {
		if (!isOwner || uploading || !e.clipboardData) return;
		const files = Array.from(e.clipboardData.files);
		if (files.length === 0) return;
		// In a text box, let plain-text pastes through; only take over when there's no text.
		if (isEditableTarget(e.target) && e.clipboardData.getData('text/plain')) return;
		e.preventDefault();
		void uploadFiles(files.map((f) => pastedFile(f, f.name)));
	}

	async function pasteImageFromClipboard() {
		sheet = '';
		try {
			const items = await navigator.clipboard.read();
			const files: File[] = [];
			for (const item of items) {
				const type = item.types.find((t) => t.startsWith('image/'));
				if (type) files.push(pastedFile(await item.getType(type)));
			}
			if (files.length === 0) {
				showToast('No image on the clipboard', 'info');
				return;
			}
			await uploadFiles(files);
		} catch {
			showToast('Clipboard access was blocked — try long-press → Paste in a text box', 'err');
		}
	}

	function switchView(nextView: typeof view) {
		view = nextView;
		searchQuery = '';
		if (nextView === 'drive') currentFolderId = '';
		void loadDrive();
	}

	function openFolder(folderId: string) {
		view = 'drive';
		searchQuery = '';
		currentFolderId = folderId;
		void loadDrive();
	}

	function onSearchInput() {
		if (searchDebounce) clearTimeout(searchDebounce);
		searchDebounce = setTimeout(() => void loadDrive(), 220);
	}

	async function approveIncomingPair() {
		if (!incomingPairCode) return;
		const res = await fetch('/api/auth', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'pair_approve', code: incomingPairCode })
		});
		const data = (await res.json()) as { ok?: boolean; error?: string; device_label?: string };
		if (data.ok) {
			showToast(`Approved ${data.device_label || 'device'}!`, 'ok');
			incomingPairCode = '';
			try {
				const u = new URL(window.location.href);
				u.searchParams.delete('pair');
				window.history.replaceState({}, '', u.toString());
			} catch {}
		} else {
			showToast(data.error || 'Pairing failed', 'err');
		}
	}

	async function uploadFiles(fileList: FileList | File[] | null) {
		if (!fileList || fileList.length === 0) return;
		const list = Array.from(fileList);
		uploading = true;
		let uploadedCount = 0;
		const newItems: IndexItem[] = [];
		try {
			for (let i = 0; i < list.length; i++) {
				const f = list[i];
				uploadStatus = `Uploading ${i + 1}/${list.length}: ${f.name}`;
				const form = new FormData();
				form.append('file', f, f.name);
				if (view === 'drive' && currentFolderId) {
					form.append('folder_id', currentFolderId);
				}
				form.append('source_device', 'web');
				const res = await fetch('/cosmo/api', { method: 'POST', body: form });
				const data = (await res.json()) as { ok?: boolean; error?: string; files?: DriveFile[] };
				if (!data.ok) throw new Error(data.error || `Failed to upload ${f.name}`);
				uploadedCount++;
				for (const up of data.files || []) {
					const item = toIndexItem(up);
					if (item) newItems.push(item);
				}
			}
			showToast(`Uploaded ${uploadedCount} file(s)`, 'ok');
			if (view !== 'drive') view = 'drive';
			await loadDrive();
			// Make new images / PDFs searchable in the background (desktop only: OCR is heavy on phones).
			const quick = newItems.filter((it) => !isSlowSource(it.source));
			unindexed = [...newItems, ...unindexed];
			if (!isMobile && quick.length) enqueueIndex(quick);
		} catch (e: any) {
			showToast(e?.message || 'Upload failed', 'err');
		} finally {
			uploading = false;
			uploadStatus = '';
			if (fileInputEl) fileInputEl.value = '';
		}
	}

	async function createFolder() {
		const name = newFolderName.trim();
		if (!name) return;
		const res = await fetch('/cosmo/api', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				action: 'create_folder',
				name,
				parent_id: view === 'drive' ? currentFolderId : ''
			})
		});
		const data = (await res.json()) as { ok?: boolean; error?: string };
		if (data.ok) {
			newFolderName = '';
			newFolderModalOpen = false;
			if (view !== 'drive') view = 'drive';
			showToast(`Created folder "${name}"`, 'ok');
			await loadDrive();
		} else {
			showToast(data.error || 'Could not create folder', 'err');
		}
	}

	async function toggleStar(type: 'file' | 'folder', id: string, current: number) {
		await fetch('/cosmo/api', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'star', target_type: type, id, starred: !current })
		});
		await loadDrive(true);
	}

	/** POSTs an action to the drive API and throws with the server's message if it fails. */
	async function driveAction(body: Record<string, unknown>) {
		const res = await fetch('/cosmo/api', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body)
		});
		const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
		if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
		return data;
	}

	async function trashItem(type: 'file' | 'folder', id: string, name: string) {
		await driveAction({ action: 'trash', target_type: type, id });
		if (previewFile?.id === id) previewFile = null;
		showToast(`Moved "${name}" to Trash`, 'info');
		await loadDrive();
	}

	async function restoreItem(type: 'file' | 'folder', id: string) {
		await driveAction({ action: 'restore', target_type: type, id });
		showToast('Restored from Trash', 'ok');
		await loadDrive();
	}

	async function deleteForever(type: 'file' | 'folder', id: string, name: string) {
		if (!confirm(`Permanently delete "${name}"? This cannot be undone.`)) return;
		await driveAction({ action: 'delete_forever', target_type: type, id });
		showToast(`Deleted "${name}"`, 'ok');
		await loadDrive();
	}

	async function emptyTrash() {
		if (!confirm('Permanently delete all items in Trash?')) return;
		await driveAction({ action: 'empty_trash' });
		showToast('Trash emptied', 'ok');
		await loadDrive();
	}

	function openRename(type: 'file' | 'folder', id: string, name: string) {
		renameTarget = { type, id, name };
		renameInput = name;
	}

	async function submitRename() {
		if (!renameTarget || !renameInput.trim()) return;
		const res = await fetch('/cosmo/api', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				action: 'rename',
				target_type: renameTarget.type,
				id: renameTarget.id,
				name: renameInput.trim()
			})
		});
		const data = (await res.json()) as { ok?: boolean; error?: string };
		if (data.ok) {
			if (previewFile && renameTarget.type === 'file' && previewFile.id === renameTarget.id) {
				previewFile = { ...previewFile, name: renameInput.trim() };
			}
			renameTarget = null;
			showToast('Renamed', 'ok');
			await loadDrive();
		} else {
			showToast(data.error || 'Rename failed', 'err');
		}
	}

	function openMove(type: 'file' | 'folder', id: string, name: string, currentParent: string) {
		moveTarget = { type, id, name, currentParent };
		moveDestFolderId = currentParent;
	}

	async function submitMove() {
		if (!moveTarget) return;
		const res = await fetch('/cosmo/api', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				action: 'move',
				target_type: moveTarget.type,
				id: moveTarget.id,
				target_folder_id: moveDestFolderId
			})
		});
		const data = (await res.json()) as { ok?: boolean; error?: string };
		if (data.ok) {
			moveTarget = null;
			showToast('Moved', 'ok');
			await loadDrive();
		} else {
			showToast(data.error || 'Move failed', 'err');
		}
	}

	function openShare(type: 'file' | 'folder', id: string, name: string, existingToken?: string) {
		shareTarget = { type, id, name, existingToken };
		shareExpiryHours = 0;
		shareCreatedUrl = existingToken ? `${window.location.origin}/cosmo/s/${existingToken}` : '';
	}

	async function createShareLink() {
		if (!shareTarget) return;
		shareBusy = true;
		try {
			const res = await fetch('/cosmo/api', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'create_share',
					target_type: shareTarget.type,
					target_id: shareTarget.id,
					label: shareTarget.name,
					expires_in_hours: shareExpiryHours,
					force_new: shareExpiryHours > 0
				})
			});
			const data = (await res.json()) as { ok?: boolean; token?: string; error?: string };
			if (data.ok && data.token) {
				shareCreatedUrl = `${window.location.origin}/cosmo/s/${data.token}`;
				shareTarget = { ...shareTarget, existingToken: data.token };
				try {
					await navigator.clipboard.writeText(shareCreatedUrl);
					showToast('Share link copied to clipboard', 'ok');
				} catch {
					showToast('Share link created', 'ok');
				}
				await loadDrive(true);
			} else {
				showToast(data.error || 'Could not create share link', 'err');
			}
		} finally {
			shareBusy = false;
		}
	}

	async function revokeShare(token: string) {
		await fetch('/cosmo/api', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'revoke_share', token })
		});
		if (shareTarget?.existingToken === token) {
			shareCreatedUrl = '';
			shareTarget = { ...shareTarget, existingToken: '' };
		}
		showToast('Share link revoked', 'info');
		await loadDrive();
	}

	async function revokeUploadLink(token: string) {
		try {
			await driveAction({ action: 'revoke_upload_link', token });
			showToast('Upload link removed. Files already sent stay in your drive.', 'info');
		} catch (err) {
			showToast(`Failed: ${err instanceof Error ? err.message : err}`, 'err');
		}
		await loadDrive(true);
	}

	function uploadLinkSummary(l: UploadLinkRow): string {
		const files = l.max_files ? `${l.files_used}/${l.max_files} files` : `${l.files_used} file${l.files_used === 1 ? '' : 's'}`;
		const cap = l.max_file_bytes >= 1024 ** 3 ? `${l.max_file_bytes / 1024 ** 3} GB` : `${Math.round(l.max_file_bytes / 1024 ** 2)} MB`;
		return `${files} · ≤ ${cap} each`;
	}

	function isTextLike(mime: string, name: string): boolean {
		return (
			mime.startsWith('text/') ||
			mime === 'application/json' ||
			/\.(md|txt|json|py|ts|js|nix|sh|yaml|yml|toml|tex|csv|css|html|svelte|rs|c|cpp|h|log|srt|vtt)$/i.test(name)
		);
	}

	async function openPreview(file: DriveFile) {
		previewFile = file;
		previewText = '';
		if (file.size_bytes <= 300_000 && isTextLike(file.mime_type, file.name)) {
			previewLoading = true;
			try {
				const res = await fetch(`/cosmo/api?action=download&id=${encodeURIComponent(file.id)}`);
				if (res.ok) previewText = await res.text();
			} finally {
				previewLoading = false;
			}
		}
	}

	async function pushClipboard() {
		const res = await fetch('/cosmo/api', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'clipboard', text: clipboardText, source: 'web_device' })
		});
		const data = (await res.json()) as { ok?: boolean };
		if (data.ok) {
			clipboardDirty = false;
			showToast('Clipboard synced across devices', 'ok');
		}
	}

	async function copyClipboard() {
		try {
			await navigator.clipboard.writeText(clipboardText);
			showToast('Copied to clipboard', 'ok');
		} catch {
			showToast('Copy failed', 'err');
		}
	}

	function fmtBytes(b: number): string {
		if (!b || b <= 0) return '0 B';
		if (b < 1024) return `${b} B`;
		if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`;
		if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(2)} MB`;
		return `${(b / 1024 ** 3).toFixed(2)} GB`;
	}

	function fmtTime(ts: number): string {
		if (!ts) return '—';
		const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
		if (diff < 60) return 'just now';
		if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
		if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
		return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
	}

	function fileIcon(mime: string, name: string): string {
		if (mime.startsWith('image/')) return 'IMG';
		if (mime.startsWith('video/')) return 'VID';
		if (mime.startsWith('audio/')) return 'AUD';
		if (mime === 'application/pdf') return 'PDF';
		if (/\.(zip|tar|gz|xz|7z|rar)$/i.test(name)) return 'ZIP';
		if (/\.(py|ts|js|rs|c|cpp|nix|sh|svelte|json|toml|yaml)$/i.test(name)) return 'CODE';
		if (/\.(md|txt|tex|doc|docx)$/i.test(name)) return 'DOC';
		return 'FILE';
	}

	const storagePct = $derived(
		Math.min(100, Math.max(storage.used_bytes > 0 ? 1 : 0, (storage.used_bytes / storage.quota_bytes) * 100))
	);
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && menuItem && (menuItem = null)} />

<svelte:head>
	<title>cosmo drive — peckhamr.com</title>
</svelte:head>

<div
	class="drive-root"
	role="region"
	aria-label="Cosmo Drive workspace"
	ondragover={(e) => {
		if (!isOwner) return;
		e.preventDefault();
		dragActive = true;
	}}
	ondragleave={(e) => {
		if (e.currentTarget === e.target) dragActive = false;
	}}
	ondrop={(e) => {
		e.preventDefault();
		dragActive = false;
		if (isOwner && e.dataTransfer?.files?.length) {
			void uploadFiles(e.dataTransfer.files);
		}
	}}
>
	<SiteBar title="Drive" accent="cosmo" flush sticky>
		{#if isOwner}
			<div class="tb-search">
				<input
					type="search"
					placeholder="Search files & folders…"
					bind:value={searchQuery}
					oninput={onSearchInput}
				/>
			</div>
			<button
				type="button"
				class="pill-btn show-sm"
				onclick={() => (sheet = 'clip')}
				aria-label="Clipboard and storage"
			>
				Clipboard
			</button>
			<button
				type="button"
				class="pill-btn"
				onclick={() => {
					accountsModalTab = 'pair';
					accountsModalOpen = true;
				}}
				title="Link Google accounts, pair new devices, or manage API tokens"
			>
				{#if isMobile}Account{:else}{authUser?.username || 'Account'} · Devices{/if}
			</button>
		{/if}
	</SiteBar>

	{#if !authChecked}
		<div class="loading-center">Checking session…</div>
	{:else if !isOwner}
		<DriveAuthGate
			nextPath={incomingPairCode ? `/cosmo?pair=${incomingPairCode}` : '/cosmo'}
			deniedEmail={authUser?.email || authUser?.username || ''}
			{oauthConfigured}
			onAuthenticated={afterAuthChange}
		/>
	{:else}
		<div class="workspace">
			<!-- Left Drive Sidebar -->
			<aside class="sidebar">
				<div class="new-actions">
					<button type="button" class="btn-upload" onclick={() => fileInputEl?.click()} disabled={uploading}>
						+ Upload Files
					</button>
					<button
						type="button"
						class="btn-new-folder"
						onclick={() => {
							newFolderName = '';
							newFolderModalOpen = true;
						}}
					>
						+ Folder
					</button>
				</div>
				<button
					type="button"
					class="btn-request"
					title="Make a link people can use to send files into this folder"
					onclick={() => (uploadLinkFolder = view === 'drive' ? currentFolderId : '')}
				>
					+ Upload link
				</button>
				<input
					bind:this={fileInputEl}
					type="file"
					multiple
					hidden
					onchange={(e) => uploadFiles((e.currentTarget as HTMLInputElement).files)}
				/>

				<nav class="nav-list">
					<button type="button" class:active={view === 'drive'} onclick={() => switchView('drive')}>
						<span>My Drive</span>
						<span class="badge">{storage.file_count}</span>
					</button>
					<button type="button" class:active={view === 'recent'} onclick={() => switchView('recent')}>
						<span>Recent</span>
					</button>
					<button type="button" class:active={view === 'starred'} onclick={() => switchView('starred')}>
						<span>Starred</span>
					</button>
					<button type="button" class:active={view === 'shares'} onclick={() => switchView('shares')}>
						<span>Shared Links</span>
					</button>
					<button type="button" class:active={view === 'trash'} onclick={() => switchView('trash')}>
						<span>Trash</span>
						{#if storage.trash_count > 0}
							<span class="badge warn">{storage.trash_count}</span>
						{/if}
					</button>
				</nav>

				{@render sideCards()}

				<div class="side-foot-links">
					<a href="/notes">Handwritten note upload moved to /notes →</a>
				</div>
			</aside>


			<!-- Main Drive Surface -->
			<main class="content">
				{#if incomingPairCode}
					<div class="pair-banner">
						<div>
							<strong>Pair new device?</strong> Code <code>{incomingPairCode.slice(0, 3)}-{incomingPairCode.slice(3)}</code> is waiting for your approval.
						</div>
						<div class="pair-banner-acts">
							<button type="button" class="sm-btn primary" onclick={approveIncomingPair}>
								Approve Device
							</button>
							<button type="button" class="sm-btn" onclick={() => (incomingPairCode = '')}>
								Dismiss
							</button>
						</div>
					</div>
				{/if}

				{#if uploading && uploadStatus}
					<div class="upload-bar">{uploadStatus}</div>
				{/if}

				{#if toast}
					<div class="toast {toastKind}">{toast}</div>
				{/if}

				<!-- Content Toolbar -->
				<div class="toolbar">
					<div class="crumbs">
						{#if searchQuery.trim()}
							<span class="crumb-title">Search: "{searchQuery.trim()}"</span>
						{:else if view === 'drive'}
							<button type="button" class="crumb-btn" onclick={() => openFolder('')}>My Drive</button>
							{#each breadcrumbs as c}
								<span class="crumb-sep">›</span>
								<button type="button" class="crumb-btn" onclick={() => openFolder(c.id)}>{c.name}</button>
							{/each}
							{#if currentCrumb}
								{@const here = currentCrumb}
								<button
									type="button"
									class="sm-btn crumb-share"
									class:shared={!!folderShareToken}
									title={folderShareToken ? `"${here.name}" has a share link` : `Make a share link for "${here.name}"`}
									onclick={() => openShare('folder', here.id, here.name, folderShareToken)}
								>
									{folderShareToken ? 'Shared' : 'Share'}
								</button>
							{/if}
						{:else if view === 'recent'}
							<span class="crumb-title">Recent Files</span>
						{:else if view === 'starred'}
							<span class="crumb-title">Starred</span>
						{:else if view === 'shares'}
							<span class="crumb-title">Shared</span>
							<button type="button" class="sm-btn" onclick={() => (uploadLinkFolder = '')}>
								+ Upload link
							</button>
						{:else if view === 'trash'}
							<span class="crumb-title">Trash</span>
							{#if folders.length > 0 || files.length > 0}
								<button type="button" class="sm-btn danger" onclick={emptyTrash}>Empty Trash</button>
							{/if}
						{/if}
					</div>

					{#if view !== 'shares'}
						<div class="tb-controls">
							<select bind:value={sortBy} onchange={() => loadDrive()} aria-label="Sort files">
								<option value="updated">Sort: Modified</option>
								<option value="name">Sort: Name</option>
								<option value="size">Sort: Size</option>
							</select>
							<div class="seg">
								<button type="button" class:active={layout === 'grid'} onclick={() => (layout = 'grid')}>
									Grid
								</button>
								<button type="button" class:active={layout === 'list'} onclick={() => (layout = 'list')}>
									List
								</button>
							</div>
						</div>
					{/if}
				</div>

				{#if searchQuery.trim() && (indexRunning || unindexedFast.length + unindexedSlow.length > 0)}
					<div class="index-hint">
						{#if indexRunning}
							<span>Indexing text for search: {indexLabel || 'starting…'}</span>
						{:else}
							<span>Text inside {unindexedSummary} isn't searchable yet.</span>
							<button type="button" class="sm-btn" onclick={indexAllPending}>{indexButtonLabel}</button>
						{/if}
					</div>
				{/if}

				{#if loading}
					<div class="empty-box">Loading…</div>
				{:else if view === 'shares'}
					<PushToggle toast={showToast} />
					{#if uploadLinks.length > 0}
						<div class="section-label keep">Upload links</div>
						<div class="table-list shares-rows ul-list">
							{#each uploadLinks as l (l.token)}
								<div class="list-row" class:dim={l.status !== 'active'}>
									<div class="lr-main">
										<span class="type-tag up">IN</span>
										<strong>{l.label || 'Upload link'}</strong>
										<span class="lr-folder">→ {l.folder_id ? l.folder_name || 'deleted folder' : 'My Drive'}</span>
									</div>
									<div class="lr-meta">
										<span>{uploadLinkSummary(l)}</span>
										<span>
											{#if l.status === 'expired'}
												closed {fmtTime(l.expires_at)}
											{:else if l.status === 'full'}
												full
											{:else}
												open until {new Date(l.expires_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
											{/if}
										</span>
										{#if l.in_progress > 0}<span>{l.in_progress} uploading</span>{/if}
										{#if l.status === 'active'}
											<button
												type="button"
												class="sm-btn"
												onclick={async () => {
													await navigator.clipboard.writeText(`${window.location.origin}/cosmo/u/${l.token}`);
													showToast('Copied upload link', 'ok');
												}}
											>
												Copy
											</button>
										{/if}
										<button type="button" class="sm-btn danger" onclick={() => revokeUploadLink(l.token)}>
											{l.status === 'active' ? 'Revoke' : 'Remove'}
										</button>
									</div>
								</div>
							{/each}
						</div>
						{#if sharesList.length > 0}<div class="section-label keep">Share links</div>{/if}
					{/if}
					{#if sharesList.length === 0 && uploadLinks.length > 0}
						<!-- upload links only -->
					{:else if sharesList.length === 0}
						<div class="empty-box">
							No links yet. <strong>Share</strong> a file or folder to let people download it, or make an
							<strong>upload link</strong> to let people send you files.
						</div>
					{:else}
						<div class="table-list shares-rows">
							{#each sharesList as s}
								<div class="list-row">
									<div class="lr-main">
										<span class="type-tag">{s.target_type.toUpperCase()}</span>
										<strong>{s.label || s.target_id}</strong>
										<a class="share-url" href={`/cosmo/s/${s.token}`} target="_blank">
											/cosmo/s/{s.token}
										</a>
									</div>
									<div class="lr-meta">
										<span>{s.download_count} dl</span>
										<span>{s.expires_at ? `exp ${fmtTime(s.expires_at)}` : 'no expiry'}</span>
										<button
											type="button"
											class="sm-btn"
											onclick={async () => {
												await navigator.clipboard.writeText(`${window.location.origin}/cosmo/s/${s.token}`);
												showToast('Copied share URL', 'ok');
											}}
										>
											Copy
										</button>
										<button type="button" class="sm-btn danger" onclick={() => revokeShare(s.token)}>
											Revoke
										</button>
									</div>
								</div>
							{/each}
						</div>
					{/if}
				{:else if folders.length === 0 && files.length === 0}
					<div class="empty-box drop-hint">
						<p>
							{#if view === 'trash'}
								Trash is empty.
							{:else if searchQuery.trim()}
								No files or folders match "{searchQuery.trim()}".
							{:else}
								Drop files anywhere here, paste an image (Ctrl/⌘+V), or click <strong>+ Upload Files</strong> to store in Cloudflare R2.
							{/if}
						</p>
						{#if view === 'drive' && !searchQuery.trim()}
							<button type="button" class="btn-upload inline" onclick={() => fileInputEl?.click()}>
								Upload Files
							</button>
						{/if}
					</div>
				{:else}
					<!-- Folders -->
					{#if folders.length > 0}
						<div class="section-label">Folders</div>
						<div class="folder-grid">
							{#each folders as f (f.id)}
								<div class="folder-card">
									<button
										type="button"
										class="folder-open"
										onclick={() => (view === 'trash' ? null : openFolder(f.id))}
									>
										<span class="fld-icon">📁</span>
										<span class="fld-name">{f.name}</span>
										{#if f.starred}<span class="star-dot" title="Starred">★</span>{/if}
										{#if f.share_token}<span class="shared-dot" title="Shared via link">🔗</span>{/if}
									</button>
									<button
										type="button"
										class="more-btn"
										onclick={(e) => openMenu(e, { type: 'folder', item: f })}
										aria-label="Actions for {f.name}">⋯</button
									>
									<div class="card-acts">
										{#if view === 'trash'}
											<button type="button" class="act-btn" onclick={() => restoreItem('folder', f.id)}>
												Restore
											</button>
											<button
												type="button"
												class="act-btn danger"
												onclick={() => deleteForever('folder', f.id, f.name)}
											>
												Delete
											</button>
										{:else}
											<button
												type="button"
												class="icon-btn"
												onclick={() => openShare('folder', f.id, f.name, f.share_token)}
												title="Share link"
												aria-label="Share {f.name}"
											>
												{@render icon('share')}
											</button>
											<button
												type="button"
												class="icon-btn"
												class:starred={f.starred === 1}
												onclick={() => toggleStar('folder', f.id, f.starred)}
												title={f.starred ? 'Unstar' : 'Star'}
												aria-label="{f.starred ? 'Unstar' : 'Star'} {f.name}"
												aria-pressed={f.starred === 1}
											>
												{@render icon(f.starred ? 'star-on' : 'star')}
											</button>
											<button
												type="button"
												class="icon-btn"
												onclick={(e) => openMenu(e, { type: 'folder', item: f })}
												title="More"
												aria-label="More actions for {f.name}"
											>
												{@render icon('more')}
											</button>
										{/if}
									</div>
								</div>
							{/each}
						</div>
					{/if}

					<!-- Files -->
					{#if files.length > 0}
						<div class="section-label">Files</div>
						{#if effectiveLayout === 'grid'}
							<div class="file-grid">
								{#each files as f (f.id)}
									<div class="file-card">
										<button type="button" class="file-thumb" onclick={() => openPreview(f)}>
											{#if f.mime_type.startsWith('image/')}
												<img
													src={`/cosmo/api?action=download&id=${encodeURIComponent(f.id)}`}
													alt={f.name}
													loading="lazy"
												/>
											{:else}
												<span class="file-glyph">{fileIcon(f.mime_type, f.name)}</span>
											{/if}
										</button>
										<div class="file-info">
											<button type="button" class="file-name" onclick={() => openPreview(f)}>
												{f.name}
											</button>
											<div class="file-meta">
												<span>{fmtBytes(f.size_bytes)}</span>
												<span>·</span>
												<span>{fmtTime(f.updated_at)}</span>
												{#if f.starred}<span class="star-dot" title="Starred">★</span>{/if}
												{#if f.share_token}<span title="Shared link active">· 🔗</span>{/if}
											</div>
											{#if f.match_snippet}
												{@render matchSnippet(f)}
											{/if}
										</div>
										<div class="card-acts">
											{#if view === 'trash'}
												<button type="button" class="act-btn" onclick={() => restoreItem('file', f.id)}>
													Restore
												</button>
												<button
													type="button"
													class="act-btn danger"
													onclick={() => deleteForever('file', f.id, f.name)}
												>
													Delete
												</button>
											{:else}
													<a
														class="icon-btn"
														href={`/cosmo/api?action=download&id=${encodeURIComponent(f.id)}&download=1`}
														download={f.name}
														title="Download"
														aria-label="Download {f.name}"
													>
														{@render icon('download')}
													</a>
													<button
														type="button"
														class="icon-btn"
														onclick={() => openShare('file', f.id, f.name, f.share_token)}
														title="Share link"
														aria-label="Share {f.name}"
													>
														{@render icon('share')}
													</button>
													{#if canConvert(f)}
														<button
															type="button"
															class="icon-btn"
															onclick={() => openConvert(f)}
															title="Convert"
															aria-label="Convert {f.name}"
														>
															{@render icon('convert')}
														</button>
													{/if}
													<button
														type="button"
														class="icon-btn"
														class:starred={f.starred === 1}
														onclick={() => toggleStar('file', f.id, f.starred)}
														title={f.starred ? 'Unstar' : 'Star'}
														aria-label="{f.starred ? 'Unstar' : 'Star'} {f.name}"
														aria-pressed={f.starred === 1}
													>
														{@render icon(f.starred ? 'star-on' : 'star')}
													</button>
													<button
														type="button"
														class="icon-btn"
														onclick={(e) => openMenu(e, { type: 'file', item: f })}
														title="More"
														aria-label="More actions for {f.name}"
													>
														{@render icon('more')}
													</button>
											{/if}
										</div>
									</div>
								{/each}
							</div>
						{:else}
							<div class="table-list">
								{#each files as f (f.id)}
									<div class="list-row">
										<button type="button" class="lr-main click" onclick={() => openPreview(f)}>
											<span class="type-tag">{fileIcon(f.mime_type, f.name)}</span>
											<span class="lr-text">
												<strong>{f.name}</strong>
												<span class="lr-sub">{fmtBytes(f.size_bytes)} · {fmtTime(f.updated_at)}</span>
												{#if f.match_snippet}
													{@render matchSnippet(f)}
												{/if}
											</span>
											{#if f.starred}<span class="star-dot" title="Starred">★</span>{/if}
											{#if f.share_token}<span title="Shared">🔗</span>{/if}
										</button>
										<button
											type="button"
											class="more-btn"
											onclick={(e) => openMenu(e, { type: 'file', item: f })}
											aria-label="Actions for {f.name}">⋯</button
										>
										<div class="lr-meta">
											<span>{fmtBytes(f.size_bytes)}</span>
											<span>{fmtTime(f.updated_at)}</span>
											{#if view === 'trash'}
												<button type="button" class="sm-btn" onclick={() => restoreItem('file', f.id)}>
													Restore
												</button>
												<button
													type="button"
													class="sm-btn danger"
													onclick={() => deleteForever('file', f.id, f.name)}
												>
													Delete
												</button>
											{:else}
													<a
														class="icon-btn"
														href={`/cosmo/api?action=download&id=${encodeURIComponent(f.id)}&download=1`}
														download={f.name}
														title="Download"
														aria-label="Download {f.name}"
													>
														{@render icon('download')}
													</a>
													<button
														type="button"
														class="icon-btn"
														onclick={() => openShare('file', f.id, f.name, f.share_token)}
														title="Share link"
														aria-label="Share {f.name}"
													>
														{@render icon('share')}
													</button>
													{#if canConvert(f)}
														<button
															type="button"
															class="icon-btn"
															onclick={() => openConvert(f)}
															title="Convert"
															aria-label="Convert {f.name}"
														>
															{@render icon('convert')}
														</button>
													{/if}
													<button
														type="button"
														class="icon-btn"
														class:starred={f.starred === 1}
														onclick={() => toggleStar('file', f.id, f.starred)}
														title={f.starred ? 'Unstar' : 'Star'}
														aria-label="{f.starred ? 'Unstar' : 'Star'} {f.name}"
														aria-pressed={f.starred === 1}
													>
														{@render icon(f.starred ? 'star-on' : 'star')}
													</button>
													<button
														type="button"
														class="icon-btn"
														onclick={(e) => openMenu(e, { type: 'file', item: f })}
														title="More"
														aria-label="More actions for {f.name}"
													>
														{@render icon('more')}
													</button>
											{/if}
										</div>
									</div>
								{/each}
							</div>
						{/if}
					{/if}
				{/if}
			</main>
		</div>

		{#if view !== 'trash' && view !== 'shares'}
			<button
				type="button"
				class="fab"
				onclick={() => (sheet = 'new')}
				disabled={uploading}
				aria-label="Upload or create folder">+</button
			>
		{/if}

		<nav class="mnav" aria-label="Drive sections">
			{#each [['drive', 'Drive'], ['recent', 'Recent'], ['starred', 'Starred'], ['shares', 'Shared'], ['trash', 'Trash']] as const as [v, label]}
				<button type="button" class:active={view === v} onclick={() => switchView(v)}>
					{label}
					{#if v === 'trash' && storage.trash_count > 0}<span class="mnav-dot"></span>{/if}
				</button>
			{/each}
		</nav>
	{/if}

	{#if dragActive}
		<div class="drop-overlay">Drop files to upload to Cosmo Drive</div>
	{/if}
</div>

<!-- Accounts, Multi-Google & Device Pairing Modal -->
<AccountDevicesModal
	open={accountsModalOpen}
	initialTab={accountsModalTab}
	initialPairCode={incomingPairCode}
	onClose={() => (accountsModalOpen = false)}
	onSignedOut={afterAuthChange}
/>

{#if uploadLinkFolder !== null}
	<UploadLinkModal
		folders={allFolders}
		folderId={uploadLinkFolder}
		onClose={() => (uploadLinkFolder = null)}
		onCreated={() => view === 'shares' && loadDrive(true)}
		toast={showToast}
	/>
{/if}

{#if convertTarget}
	<ConvertModal
		file={convertTarget}
		siblingNames={files.filter((x) => x.folder_id === convertTarget?.folder_id).map((x) => x.name)}
		onClose={() => (convertTarget = null)}
		onSaved={onConverted}
		onIndexed={(id) => (unindexed = unindexed.filter((u) => u.id !== id))}
	/>
{/if}

<!-- File Preview Modal -->
{#if previewFile}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="modal-bg" onclick={() => (previewFile = null)}>
		<div class="preview-dialog" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
			<div class="pd-head">
				<div class="pd-title">
					<strong>{previewFile.name}</strong>
					<span>{fmtBytes(previewFile.size_bytes)} · {previewFile.mime_type}</span>
				</div>
				<div class="pd-acts">
					{#if canConvert(previewFile)}
						{@const pf = previewFile}
						<button type="button" class="sm-btn" onclick={() => openConvert(pf)}>Convert</button>
					{/if}
					<button
						type="button"
						class="sm-btn"
						onclick={() => previewFile && openShare('file', previewFile.id, previewFile.name, previewFile.share_token)}
					>
						Share
					</button>
					<a
						class="sm-btn primary"
						href={`/cosmo/api?action=download&id=${encodeURIComponent(previewFile.id)}&download=1`}
						download={previewFile.name}
					>
						Download
					</a>
					<button type="button" class="sm-btn" onclick={() => (previewFile = null)}>×</button>
				</div>
			</div>
			<div class="pd-body">
				{#if previewFile.mime_type.startsWith('image/')}
					<img src={`/cosmo/api?action=download&id=${encodeURIComponent(previewFile.id)}`} alt={previewFile.name} />
				{:else if previewFile.mime_type.startsWith('video/')}
					<!-- svelte-ignore a11y_media_has_caption -->
					<video src={`/cosmo/api?action=download&id=${encodeURIComponent(previewFile.id)}`} controls></video>
				{:else if previewFile.mime_type.startsWith('audio/')}
					<audio src={`/cosmo/api?action=download&id=${encodeURIComponent(previewFile.id)}`} controls></audio>
				{:else if previewFile.mime_type === 'application/pdf'}
					<iframe src={`/cosmo/api?action=download&id=${encodeURIComponent(previewFile.id)}`} title={previewFile.name}></iframe>
				{:else if previewLoading}
					<div class="empty-box">Loading preview…</div>
				{:else if previewText}
					<pre>{previewText}</pre>
				{:else}
					<div class="empty-box">No inline preview for this file type. Use Download above.</div>
				{/if}
			</div>
		</div>
	</div>
{/if}

<!-- New Folder Modal -->
{#if newFolderModalOpen}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="modal-bg" onclick={() => (newFolderModalOpen = false)}>
		<div class="sm-dialog" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
			<h3>New Folder</h3>
			<input
				type="text"
				class="d-input"
				placeholder="Folder name"
				bind:value={newFolderName}
				onkeydown={(e) => e.key === 'Enter' && createFolder()}
			/>
			<div class="d-foot">
				<button type="button" class="sm-btn" onclick={() => (newFolderModalOpen = false)}>Cancel</button>
				<button type="button" class="sm-btn primary" onclick={createFolder}>Create</button>
			</div>
		</div>
	</div>
{/if}

<!-- Rename Modal -->
{#if renameTarget}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="modal-bg" onclick={() => (renameTarget = null)}>
		<div class="sm-dialog" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
			<h3>Rename {renameTarget.type}</h3>
			<input
				type="text"
				class="d-input"
				bind:value={renameInput}
				onkeydown={(e) => e.key === 'Enter' && submitRename()}
			/>
			<div class="d-foot">
				<button type="button" class="sm-btn" onclick={() => (renameTarget = null)}>Cancel</button>
				<button type="button" class="sm-btn primary" onclick={submitRename}>Save</button>
			</div>
		</div>
	</div>
{/if}

<!-- Move Modal -->
{#if moveTarget}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="modal-bg" onclick={() => (moveTarget = null)}>
		<div class="sm-dialog" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
			<h3>Move "{moveTarget.name}"</h3>
			<select class="d-input" bind:value={moveDestFolderId}>
				<option value="">My Drive (root)</option>
				{#each allFolders as fl}
					{#if !(moveTarget.type === 'folder' && fl.id === moveTarget.id)}
						<option value={fl.id}>📁 {fl.name}</option>
					{/if}
				{/each}
			</select>
			<div class="d-foot">
				<button type="button" class="sm-btn" onclick={() => (moveTarget = null)}>Cancel</button>
				<button type="button" class="sm-btn primary" onclick={submitMove}>Move Here</button>
			</div>
		</div>
	</div>
{/if}

<!-- Share Link Modal -->
{#if shareTarget}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="modal-bg" onclick={() => (shareTarget = null)}>
		<div class="sm-dialog" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
			<h3>Share "{shareTarget.name}"</h3>
			<p class="d-desc">Anyone with this link can view & download this {shareTarget.type} without signing in.</p>
			<select class="d-input" bind:value={shareExpiryHours}>
				<option value={0}>No expiration</option>
				<option value={24}>Expires in 24 hours</option>
				<option value={168}>Expires in 7 days</option>
				<option value={720}>Expires in 30 days</option>
			</select>
			{#if shareCreatedUrl}
				<div class="share-copy-box">
					<code>{shareCreatedUrl}</code>
					<button
						type="button"
						class="sm-btn primary"
						onclick={async () => {
							await navigator.clipboard.writeText(shareCreatedUrl);
							showToast('Copied!', 'ok');
						}}
					>
						Copy
					</button>
				</div>
			{/if}
			<div class="d-foot">
				{#if shareTarget.existingToken}
					<button
						type="button"
						class="sm-btn danger"
						onclick={() => shareTarget?.existingToken && revokeShare(shareTarget.existingToken)}
					>
						Revoke Link
					</button>
				{/if}
				<div style="flex: 1;"></div>
				<button type="button" class="sm-btn" onclick={() => (shareTarget = null)}>Close</button>
				<button type="button" class="sm-btn primary" disabled={shareBusy} onclick={createShareLink}>
					{shareCreatedUrl ? 'Generate New Link' : 'Create Share Link'}
				</button>
			</div>
		</div>
	</div>
{/if}

{#snippet sideCards()}
	<!-- Storage Meter -->
	<div class="side-card">
		<div class="side-card-head">
			<span>R2 Storage</span>
			<span>{fmtBytes(storage.used_bytes)} / 10 GB</span>
		</div>
		<div class="meter-track">
			<div class="meter-fill" style="width: {storagePct}%"></div>
		</div>
	</div>

	<!-- Search inside media -->
	{#if indexRunning || unindexedFast.length || unindexedSlow.length}
		<div class="side-card">
			<div class="side-card-head">
				<span>Search inside files</span>
				{#if indexRunning}<span>{indexDone} done</span>{/if}
			</div>
			{#if indexRunning}
				<p class="index-status">{indexLabel || 'Starting…'}</p>
				<div class="clip-btns">
					<button type="button" class="sm-btn" onclick={() => (indexStop = true)}>Stop after this file</button>
				</div>
			{:else}
				<p class="index-status">
					{unindexedSummary} not searchable yet. Text is read in this browser{unindexedFast.length
						? '.'
						: '; transcription runs at roughly real time.'}
				</p>
				{#if unindexedSlow.length && unindexedFast.length}
					<label class="index-av">
						<input type="checkbox" bind:checked={indexIncludeAv} />
						<span>Include recordings (slow, roughly real time)</span>
					</label>
				{/if}
				<div class="clip-btns">
					<button type="button" class="sm-btn primary" onclick={indexAllPending}>{indexButtonLabel}</button>
				</div>
			{/if}
		</div>
	{/if}

	<!-- Cross-Device Shared Clipboard & Laptop Status -->
	<div class="side-card">
		<div class="side-card-head">
			<span>Clipboard</span>
			<span class="dev-pill" class:online={device.online}>
				<span class="dot"></span>
				{device.hostname}
			</span>
		</div>
		<textarea
			class="clip-area"
			rows="3"
			placeholder="Paste text to sync across devices…"
			bind:value={clipboardText}
			oninput={() => (clipboardDirty = true)}
		></textarea>
		<div class="clip-btns">
			<button type="button" class="sm-btn primary" onclick={pushClipboard}>Push</button>
			<button type="button" class="sm-btn" onclick={copyClipboard}>Copy</button>
		</div>
	</div>
{/snippet}

{#snippet matchSnippet(f: DriveFile)}
	<span class="match-snip" title={f.text_source === 'transcript' ? 'Found in transcript' : f.text_source === 'pdf' ? 'Found in PDF text' : 'Found in image text'}>
		…{#each highlightParts(f.match_snippet || '', searchQuery) as part}{#if part.hit}<mark>{part.t}</mark>{:else}{part.t}{/if}{/each}…
	</span>
{/snippet}

{#snippet icon(name: 'download' | 'share' | 'convert' | 'star' | 'star-on' | 'more')}
	<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
		{#if name === 'download'}
			<path d="M12 4v11" /><path d="m7 10 5 5 5-5" /><path d="M5 20h14" />
		{:else if name === 'share'}
			<path d="M12 3v12" /><path d="m8 7 4-4 4 4" /><path d="M6 12H5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7a1 1 0 0 0-1-1h-1" />
		{:else if name === 'star' || name === 'star-on'}
			<path
				d="m12 3 2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 16.9l-5.4 2.9 1.1-6.1-4.5-4.3 6.1-.8z"
				fill={name === 'star-on' ? 'currentColor' : 'none'}
			/>
		{:else if name === 'convert'}
			<path d="M4 8h13" /><path d="m14 4 4 4-4 4" /><path d="M20 16H7" /><path d="m10 12-4 4 4 4" />
		{:else}
			<circle cx="5" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.3" fill="currentColor" stroke="none" />
		{/if}
	</svg>
{/snippet}

<!-- Desktop: ⋯ popover with the less-common actions -->
{#if menuItem && menuAnchor}
	{@const m = menuItem}
	{@const a = menuAnchor}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="pop-bg" onclick={() => (menuItem = null)} oncontextmenu={(e) => (e.preventDefault(), (menuItem = null))}>
		<div
			class="pop"
			style:right={`${a.right}px`}
			style:top={a.up ? 'auto' : `${a.top}px`}
			style:bottom={a.up ? `${window.innerHeight - a.top}px` : 'auto'}
			onclick={(e) => e.stopPropagation()}
			role="menu"
			tabindex="-1"
		>
			{#if m.type === 'file' && canEditInMedia(m.item)}
				<a role="menuitem" href={mediaHref(m.item)} onclick={() => (menuItem = null)}>Edit in Studio</a>
			{/if}
			{#if m.type === 'file' && toIndexItem(m.item)}
				{@const ii = toIndexItem(m.item)!}
				<button type="button" role="menuitem" onclick={() => fromMenu(() => enqueueIndex([ii]))}>Make text searchable</button>
			{/if}
			{#if m.type === 'folder'}
				{@const fid = m.item.id}
				<button type="button" role="menuitem" onclick={() => fromMenu(() => (uploadLinkFolder = fid))}>Upload link…</button>
			{/if}
			<button type="button" role="menuitem" onclick={() => fromMenu(() => openRename(m.type, m.item.id, m.item.name))}>
				Rename
			</button>
			<button
				type="button"
				role="menuitem"
				onclick={() =>
					fromMenu(() =>
						openMove(m.type, m.item.id, m.item.name, m.type === 'file' ? m.item.folder_id : m.item.parent_id)
					)}
			>
				Move
			</button>
			<div class="pop-sep"></div>
			<button type="button" role="menuitem" class="danger" onclick={() => fromMenu(() => trashItem(m.type, m.item.id, m.item.name))}>
				Move to Trash
			</button>
		</div>
	</div>
{/if}

<!-- Mobile: per-item action sheet -->
{#if menuItem && !menuAnchor}
	{@const m = menuItem}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="sheet-bg" onclick={() => (menuItem = null)}>
		<div class="sheet" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
			<div class="sheet-title">{m.item.name}</div>
			{#if view === 'trash'}
				<button type="button" onclick={() => fromMenu(() => restoreItem(m.type, m.item.id))}>Restore</button>
				<button
					type="button"
					class="danger"
					onclick={() => fromMenu(() => deleteForever(m.type, m.item.id, m.item.name))}
				>
					Delete forever
				</button>
			{:else}
				{#if m.type === 'file'}
					<button type="button" onclick={() => fromMenu(() => openPreview(m.item))}>Open</button>
					<a
						href={`/cosmo/api?action=download&id=${encodeURIComponent(m.item.id)}&download=1`}
						download={m.item.name}
						onclick={() => (menuItem = null)}>Download</a
					>
					{#if canConvert(m.item)}
						{@const cf = m.item}
						<button type="button" onclick={() => fromMenu(() => openConvert(cf))}>Convert</button>
					{/if}
					{#if canEditInMedia(m.item)}
						<a href={mediaHref(m.item)} onclick={() => (menuItem = null)}>Edit in Studio</a>
					{/if}
					{#if toIndexItem(m.item)}
						{@const ii = toIndexItem(m.item)!}
						<button type="button" onclick={() => fromMenu(() => enqueueIndex([ii]))}>Make text searchable</button>
					{/if}
				{/if}
				<button type="button" onclick={() => fromMenu(() => toggleStar(m.type, m.item.id, m.item.starred))}>
					{m.item.starred ? 'Unstar' : 'Star'}
				</button>
				<button
					type="button"
					onclick={() => fromMenu(() => openShare(m.type, m.item.id, m.item.name, m.item.share_token))}
				>
					Share link
				</button>
				{#if m.type === 'folder'}
					{@const fid = m.item.id}
					<button type="button" onclick={() => fromMenu(() => (uploadLinkFolder = fid))}>Upload link</button>
				{/if}
				<button type="button" onclick={() => fromMenu(() => openRename(m.type, m.item.id, m.item.name))}>
					Rename
				</button>
				<button
					type="button"
					onclick={() =>
						fromMenu(() =>
							openMove(
								m.type,
								m.item.id,
								m.item.name,
								m.type === 'file' ? m.item.folder_id : m.item.parent_id
							)
						)}
				>
					Move
				</button>
				<button
					type="button"
					class="danger"
					onclick={() => fromMenu(() => trashItem(m.type, m.item.id, m.item.name))}
				>
					Move to Trash
				</button>
			{/if}
			<button type="button" class="cancel" onclick={() => (menuItem = null)}>Cancel</button>
		</div>
	</div>
{/if}

<!-- Mobile: new / clipboard sheets -->
{#if sheet}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="sheet-bg" onclick={() => (sheet = '')}>
		<div class="sheet" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
			{#if sheet === 'new'}
				<button
					type="button"
					onclick={() => {
						sheet = '';
						fileInputEl?.click();
					}}
				>
					Upload files
				</button>
				{#if canReadClipboard}
					<button type="button" onclick={pasteImageFromClipboard}>Paste image</button>
				{/if}
				<button
					type="button"
					onclick={() => {
						sheet = '';
						newFolderName = '';
						newFolderModalOpen = true;
					}}
				>
					New folder
				</button>
				<button
					type="button"
					onclick={() => {
						sheet = '';
						uploadLinkFolder = view === 'drive' ? currentFolderId : '';
					}}
				>
					Upload link (let others send files)
				</button>
			{:else}
				{@render sideCards()}
			{/if}
			<button type="button" class="cancel" onclick={() => (sheet = '')}>Close</button>
		</div>
	</div>
{/if}

<style>
	.drive-root {
		min-height: 100vh;
		display: flex;
		flex-direction: column;
		background: var(--mp-bg);
		color: var(--mp-text);
		position: relative;
	}
	.sep {
		color: var(--mp-text-faint);
	}
	.tb-search {
		flex: 1;
		max-width: 440px;
	}
	.tb-search input {
		width: 100%;
		padding: 0.42rem 0.75rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.8rem;
		box-sizing: border-box;
	}
	.pill-btn,
	.icon-btn {
		padding: 0.38rem 0.7rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.76rem;
		cursor: pointer;
	}
	.pill-btn:hover,
	.icon-btn:hover {
		border-color: var(--mp-accent);
		color: var(--mp-accent);
	}
	.loading-center {
		padding: 4rem 1rem;
		text-align: center;
		font-family: var(--ui-font);
		font-size: 0.88rem;
		color: var(--mp-text-muted);
	}
	.workspace {
		flex: 1;
		display: flex;
		min-height: calc(100vh - 53px);
	}
	.sidebar {
		width: 256px;
		flex-shrink: 0;
		background: var(--mp-bg-elevated);
		border-right: 1px solid var(--mp-border);
		padding: 0.9rem 0.8rem;
		display: flex;
		flex-direction: column;
		gap: 0.85rem;
	}
	.new-actions {
		display: flex;
		gap: 0.45rem;
	}
	.btn-upload {
		flex: 1;
		padding: 0.58rem 0.75rem;
		border-radius: var(--r-sm);
		border: none;
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		font-family: var(--ui-font);
		font-size: 0.8rem;
		font-weight: 700;
		cursor: pointer;
	}
	.btn-upload:hover {
		background: var(--mp-btn-hover);
		color: var(--mp-btn-hover-fg);
	}
	.btn-upload.inline {
		flex: none;
		padding: 0.55rem 1.1rem;
	}
	.btn-new-folder {
		padding: 0.58rem 0.65rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.78rem;
		font-weight: 600;
		cursor: pointer;
	}
	.btn-request {
		margin-top: -0.35rem;
		padding: 0.35rem 0.2rem;
		border: none;
		background: transparent;
		color: var(--mp-text-muted);
		font-family: var(--ui-font);
		font-size: 0.76rem;
		text-align: left;
		cursor: pointer;
	}
	.btn-request:hover {
		color: var(--mp-accent);
	}
	.btn-new-folder:hover {
		border-color: var(--mp-accent);
		color: var(--mp-accent);
	}
	.nav-list {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.nav-list button {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0.5rem 0.7rem;
		border-radius: var(--r-sm);
		border: 1px solid transparent;
		background: transparent;
		color: var(--mp-text-body);
		font-family: var(--ui-font);
		font-size: 0.82rem;
		cursor: pointer;
		text-align: left;
	}
	.nav-list button:hover {
		background: var(--mp-bg-hover);
	}
	.nav-list button.active {
		background: color-mix(in srgb, var(--mp-accent) 14%, transparent);
		border-color: color-mix(in srgb, var(--mp-accent) 45%, transparent);
		color: var(--mp-accent);
		font-weight: 700;
	}
	.badge {
		font-size: 0.7rem;
		padding: 0.08rem 0.4rem;
		border-radius: 99px;
		background: var(--mp-bg-subtle);
		color: var(--mp-text-muted);
	}
	.badge.warn {
		color: var(--mp-orange);
	}
	.side-card {
		padding: 0.7rem;
		border-radius: var(--r-sm);
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}
	.side-card-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		font-family: var(--ui-font);
		font-size: 0.72rem;
		color: var(--mp-text-muted);
	}
	.meter-track {
		height: 6px;
		border-radius: 99px;
		background: var(--mp-bg-subtle);
		overflow: hidden;
	}
	.meter-fill {
		height: 100%;
		background: var(--mp-accent);
	}
	.dev-pill {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		color: var(--mp-text-faint);
	}
	.dev-pill.online {
		color: var(--mp-green);
	}
	.dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: currentColor;
	}
	.clip-area {
		width: 100%;
		resize: vertical;
		padding: 0.45rem 0.55rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font-family: var(--mono-font);
		font-size: 0.76rem;
		box-sizing: border-box;
	}
	.clip-btns {
		display: flex;
		gap: 0.4rem;
	}
	.side-foot-links {
		margin-top: auto;
		font-family: var(--ui-font);
		font-size: 0.72rem;
	}
	.side-foot-links a {
		color: var(--mp-text-muted);
	}
	.side-foot-links a:hover {
		color: var(--mp-accent);
	}
	.content {
		flex: 1;
		min-width: 0;
		padding: 1rem 1.35rem 2.5rem;
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	.pair-banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		flex-wrap: wrap;
		padding: 0.75rem 1rem;
		border-radius: var(--r-sm);
		background: color-mix(in srgb, var(--mp-accent) 14%, transparent);
		border: 1px solid color-mix(in srgb, var(--mp-accent) 55%, transparent);
		font-size: 0.85rem;
	}
	.pair-banner code {
		font-family: var(--mono-font);
		font-weight: 700;
		color: var(--mp-accent);
	}
	.pair-banner-acts {
		display: flex;
		gap: 0.45rem;
	}
	.upload-bar {
		padding: 0.55rem 0.85rem;
		border-radius: var(--r-sm);
		background: color-mix(in srgb, var(--mp-cyan) 14%, transparent);
		border: 1px solid color-mix(in srgb, var(--mp-cyan) 45%, transparent);
		font-family: var(--ui-font);
		font-size: 0.8rem;
		color: var(--mp-cyan);
	}
	.toast {
		padding: 0.5rem 0.8rem;
		border-radius: var(--r-sm);
		font-family: var(--ui-font);
		font-size: 0.78rem;
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-elevated);
	}
	.toast.ok {
		color: var(--mp-green);
		border-color: color-mix(in srgb, var(--mp-green) 50%, transparent);
	}
	.toast.err {
		color: var(--mp-red);
		border-color: color-mix(in srgb, var(--mp-red) 50%, transparent);
	}
	.toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		flex-wrap: wrap;
		padding-bottom: 0.65rem;
		border-bottom: 1px solid var(--mp-border);
	}
	.crumbs {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex-wrap: wrap;
	}
	.crumb-share {
		margin-left: 0.35rem;
	}
	.crumb-share.shared {
		border-color: var(--mp-green, #2a8a4a);
		color: var(--mp-green, #2a8a4a);
	}
	.crumb-btn,
	.crumb-title {
		background: transparent;
		border: none;
		padding: 0.2rem 0.35rem;
		border-radius: var(--r-sm);
		color: var(--mp-text);
		font-size: 1rem;
		font-weight: 700;
		cursor: pointer;
	}
	.crumb-btn:hover {
		background: var(--mp-bg-subtle);
		color: var(--mp-accent);
	}
	.crumb-sep {
		color: var(--mp-text-faint);
	}
	.tb-controls {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.tb-controls select {
		padding: 0.35rem 0.55rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.75rem;
	}
	.seg {
		display: flex;
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-sm);
		overflow: hidden;
	}
	.seg button {
		padding: 0.34rem 0.6rem;
		border: none;
		background: var(--mp-bg-elevated);
		color: var(--mp-text-muted);
		font-family: var(--ui-font);
		font-size: 0.74rem;
		cursor: pointer;
	}
	.seg button.active {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		font-weight: 700;
	}
	.section-label {
		font-family: var(--ui-font);
		font-size: 0.74rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--mp-text-faint);
	}
	.folder-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
		gap: 0.65rem;
	}
	.folder-card {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		padding: 0.55rem 0.65rem;
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}
	.folder-card:hover {
		border-color: var(--mp-border-strong);
	}
	.folder-open {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		background: transparent;
		border: none;
		padding: 0.15rem 0;
		color: var(--mp-text);
		font-size: 0.9rem;
		font-weight: 600;
		cursor: pointer;
		text-align: left;
		min-width: 0;
	}
	.fld-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		flex: 1;
	}
	.file-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(205px, 1fr));
		gap: 0.75rem;
	}
	.file-card {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		overflow: hidden;
		display: flex;
		flex-direction: column;
	}
	.file-card:hover {
		border-color: var(--mp-border-strong);
	}
	.file-thumb {
		height: 128px;
		border: none;
		padding: 0;
		background: var(--mp-bg);
		display: flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
		overflow: hidden;
	}
	.file-thumb img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.file-glyph {
		font-family: var(--ui-font);
		font-size: 0.95rem;
		font-weight: 700;
		color: var(--mp-cyan);
		padding: 0.4rem 0.75rem;
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-sm);
		background: var(--mp-bg-elevated);
	}
	.file-info {
		padding: 0.55rem 0.65rem 0.3rem;
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}
	.file-name {
		background: transparent;
		border: none;
		padding: 0;
		color: var(--mp-text);
		font-size: 0.85rem;
		font-weight: 600;
		text-align: left;
		cursor: pointer;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.file-name:hover {
		color: var(--mp-accent);
	}
	.file-meta {
		font-family: var(--ui-font);
		font-size: 0.7rem;
		color: var(--mp-text-faint);
		display: flex;
		gap: 0.3rem;
	}
	.card-acts {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
		padding: 0.35rem 0.55rem 0.55rem;
	}
	.icon-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 1.85rem;
		height: 1.85rem;
		padding: 0;
		border-radius: var(--r-sm);
		border: 1px solid transparent;
		background: transparent;
		color: var(--mp-text-muted);
		cursor: pointer;
		text-decoration: none;
		flex-shrink: 0;
	}
	.icon-btn:hover {
		background: var(--mp-bg);
		border-color: var(--mp-border);
		color: var(--mp-accent);
	}
	.icon-btn:focus-visible {
		outline: 2px solid var(--mp-accent);
		outline-offset: 1px;
	}
	.match-snip {
		display: block;
		margin-top: 0.2rem;
		font-family: var(--ui-font);
		font-size: 0.72rem;
		font-weight: 400;
		line-height: 1.35;
		color: var(--mp-text-muted);
		overflow: hidden;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		white-space: normal;
		word-break: break-word;
	}
	.match-snip mark {
		background: color-mix(in srgb, var(--mp-yellow) 38%, transparent);
		color: inherit;
		border-radius: 2px;
		padding: 0 1px;
	}
	.file-info .match-snip {
		padding: 0 0.1rem;
	}
	.index-hint {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.6rem;
		flex-wrap: wrap;
		padding: 0.5rem 0.75rem;
		border-radius: var(--r-sm);
		border: 1px dashed var(--mp-border-strong);
		font-family: var(--ui-font);
		font-size: 0.78rem;
		color: var(--mp-text-muted);
	}
	.index-status {
		margin: 0.35rem 0 0.5rem;
		font-family: var(--ui-font);
		font-size: 0.74rem;
		line-height: 1.4;
		color: var(--mp-text-muted);
		overflow-wrap: anywhere;
	}
	.index-av {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		margin-bottom: 0.5rem;
		font-family: var(--ui-font);
		font-size: 0.74rem;
		color: var(--mp-text-muted);
	}
	.icon-btn.starred {
		color: var(--mp-yellow);
	}
	/* Desktop shows star state on the icon; phones (no icon row) get this marker. */
	.star-dot {
		display: none;
		color: var(--mp-yellow);
		font-size: 0.8em;
	}
	.pop-bg {
		position: fixed;
		inset: 0;
		z-index: 165;
	}
	.pop {
		position: fixed;
		min-width: 11rem;
		padding: 0.3rem;
		display: flex;
		flex-direction: column;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-md);
		box-shadow: 0 14px 36px -12px rgba(0, 0, 0, 0.35);
	}
	.pop > button {
		text-align: left;
		padding: 0.48rem 0.7rem;
		border: none;
		border-radius: var(--r-sm);
		background: transparent;
		color: var(--mp-text);
		font: 500 0.82rem var(--ui-font);
		cursor: pointer;
	}
	.pop > a {
		padding: 0.48rem 0.7rem;
		border-radius: var(--r-sm);
		color: var(--mp-text);
		font: 500 0.82rem var(--ui-font);
		text-decoration: none;
	}
	.pop > a:hover,
	.pop > a:focus-visible,
	.pop > button:hover,
	.pop > button:focus-visible {
		background: var(--mp-bg-hover, var(--mp-bg));
		outline: none;
	}
	.pop > button.danger {
		color: var(--mp-red);
	}
	.pop-sep {
		height: 1px;
		margin: 0.25rem 0.3rem;
		background: var(--mp-border);
	}
	.act-btn {
		padding: 0.18rem 0.42rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
		color: var(--mp-text-muted);
		font-family: var(--ui-font);
		font-size: 0.68rem;
		cursor: pointer;
		text-decoration: none;
	}
	.act-btn:hover {
		border-color: var(--mp-accent);
		color: var(--mp-accent);
	}
	.act-btn.starred {
		color: var(--mp-yellow);
		border-color: color-mix(in srgb, var(--mp-yellow) 55%, transparent);
	}
	.act-btn.danger:hover {
		color: var(--mp-red);
		border-color: var(--mp-red);
	}
	.table-list {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}
	.list-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		flex-wrap: wrap;
		padding: 0.55rem 0.75rem;
		border-radius: var(--r-sm);
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
	}
	.lr-main {
		display: flex;
		align-items: center;
		gap: 0.55rem;
		min-width: 0;
		flex: 1;
		background: transparent;
		border: none;
		padding: 0;
		color: var(--mp-text);
		text-align: left;
		font-size: 0.88rem;
	}
	.lr-main.click {
		cursor: pointer;
	}
	.lr-main strong {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.lr-meta {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		flex-wrap: wrap;
		font-family: var(--ui-font);
		font-size: 0.74rem;
		color: var(--mp-text-muted);
	}
	.type-tag {
		font-family: var(--ui-font);
		font-size: 0.66rem;
		font-weight: 700;
		padding: 0.12rem 0.38rem;
		border-radius: 6px;
		background: var(--mp-bg-subtle);
		color: var(--mp-cyan);
		flex-shrink: 0;
	}
	.type-tag.up {
		color: var(--mp-green, #2a8a4a);
	}
	.lr-folder {
		flex-shrink: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 0.78rem;
		color: var(--mp-text-muted);
	}
	.list-row.dim {
		opacity: 0.6;
	}
	.ul-list {
		margin-bottom: 1.1rem;
	}
	.share-url {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--mono-font);
		font-size: 0.75rem;
		color: var(--mp-cyan);
	}
	.sm-btn {
		padding: 0.34rem 0.65rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.74rem;
		cursor: pointer;
		text-decoration: none;
	}
	.sm-btn:hover {
		border-color: var(--mp-accent);
		color: var(--mp-accent);
	}
	.sm-btn.primary {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		border-color: var(--mp-btn-bg);
		font-weight: 600;
	}
	.sm-btn.danger {
		color: var(--mp-red);
		border-color: color-mix(in srgb, var(--mp-red) 45%, transparent);
	}
	.empty-box {
		padding: 3rem 1.5rem;
		text-align: center;
		color: var(--mp-text-muted);
		font-size: 0.9rem;
		border: 1px dashed var(--mp-border-strong);
		border-radius: var(--r-md);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.8rem;
	}
	.drop-overlay {
		position: fixed;
		inset: 0;
		z-index: 200;
		background: rgba(25, 24, 26, 0.76);
		display: flex;
		align-items: center;
		justify-content: center;
		font-family: var(--ui-font);
		font-size: 1.25rem;
		font-weight: 700;
		color: #ffd866;
		border: 3px dashed #ffd866;
		pointer-events: none;
	}
	.modal-bg {
		position: fixed;
		inset: 0;
		z-index: 160;
		background: rgba(12, 11, 14, 0.64);
		backdrop-filter: blur(4px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 1rem;
	}
	.preview-dialog {
		width: min(980px, 100%);
		max-height: 90vh;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-md);
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}
	.pd-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.75rem 1rem;
		border-bottom: 1px solid var(--mp-border);
	}
	.pd-title {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.pd-title strong {
		font-size: 0.95rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.pd-title span {
		font-family: var(--ui-font);
		font-size: 0.72rem;
		color: var(--mp-text-muted);
	}
	.pd-acts {
		display: flex;
		gap: 0.4rem;
		flex-shrink: 0;
	}
	.pd-body {
		padding: 1rem;
		overflow: auto;
		display: flex;
		justify-content: center;
	}
	.pd-body img,
	.pd-body video {
		max-width: 100%;
		max-height: 74vh;
		border-radius: var(--r-sm);
	}
	.pd-body audio {
		width: 100%;
	}
	.pd-body iframe {
		width: 100%;
		height: 74vh;
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		background: #fff;
	}
	.pd-body pre {
		width: 100%;
		margin: 0;
		padding: 0.9rem;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		font-family: var(--mono-font);
		font-size: 0.8rem;
		line-height: 1.5;
		overflow: auto;
		max-height: 72vh;
	}
	.sm-dialog {
		width: min(440px, 100%);
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-md);
		padding: 1.15rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.sm-dialog h3 {
		margin: 0;
		font-size: 1rem;
	}
	.d-desc {
		margin: 0;
		font-size: 0.82rem;
		color: var(--mp-text-muted);
	}
	.d-input {
		width: 100%;
		padding: 0.52rem 0.7rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.84rem;
		box-sizing: border-box;
	}
	.d-foot {
		display: flex;
		justify-content: flex-end;
		gap: 0.45rem;
		margin-top: 0.25rem;
	}
	.share-copy-box {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		padding: 0.45rem 0.6rem;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-sm);
	}
	.share-copy-box code {
		flex: 1;
		font-family: var(--mono-font);
		font-size: 0.75rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	/* ---------------- Bloom ---------------- */
	.drive-root {
		background: transparent;
	}
	.workspace {
		gap: 1rem;
		padding: 0 1rem 1rem;
	}
	.sidebar {
		margin-top: 0.25rem;
		align-self: flex-start;
		position: sticky;
		top: 4.25rem;
		border: none;
		border-radius: 24px;
		background: var(--card);
		padding: 1rem;
	}
	.btn-upload {
		border-radius: 999px;
		background: var(--grad);
		color: #fff;
	}
	:global([data-theme='dark']) .btn-upload {
		color: #1a1320;
	}
	.btn-upload:hover {
		background: var(--grad);
		filter: brightness(1.06);
	}
	.btn-new-folder {
		border: none;
		border-radius: 999px;
		background: var(--t2);
	}
	.nav-list button {
		border-radius: 999px;
		font-size: 0.9rem;
		padding: 0.55rem 0.85rem;
	}
	.nav-list button.active {
		background: var(--t2);
		border-color: transparent;
		color: var(--ink);
	}
	.side-card {
		border: none;
		border-radius: 18px;
		background: var(--t4);
	}
	.meter-fill {
		background: var(--grad);
	}
	.content {
		padding: 0.5rem 0.5rem 2.5rem;
	}
	.toolbar {
		border-bottom: none;
		padding-bottom: 0;
	}
	.crumb-title {
		font-family: var(--serif);
		font-weight: 400;
		font-size: 1.9rem;
		letter-spacing: -0.01em;
	}
	.folder-card,
	.file-card,
	.list-row {
		border: none;
		border-radius: 20px;
		background: var(--card);
		transition: transform 0.18s ease, box-shadow 0.18s ease;
	}
	.folder-card:hover,
	.file-card:hover,
	.list-row:hover {
		transform: translateY(-2px);
		box-shadow: 0 14px 30px -22px rgba(42, 34, 51, 0.5);
	}
	.folder-card {
		background: var(--t5);
	}
	.tb-search input {
		border: none;
		border-radius: 999px;
		background: var(--card);
		padding: 0.5rem 1rem;
		font-family: var(--sans);
	}
	.pill-btn {
		border: none;
		border-radius: 999px;
		background: var(--card);
	}
	.empty-box,
	.pair-banner {
		border-radius: 20px;
	}

	/* ---------------- Mobile (≤820px): bottom tabs, list rows, ⋯ sheets ---------------- */
	.show-sm,
	.more-btn,
	.lr-sub,
	.mnav,
	.fab {
		display: none;
	}
	.lr-text {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.sheet-bg {
		position: fixed;
		inset: 0;
		z-index: 170;
		background: rgba(12, 11, 14, 0.5);
		display: flex;
		align-items: flex-end;
	}
	.sheet {
		width: 100%;
		max-height: 85vh;
		overflow: auto;
		box-sizing: border-box;
		background: var(--b-bg, var(--mp-bg-elevated));
		border-radius: 22px 22px 0 0;
		padding: 0.6rem 1rem calc(1rem + env(safe-area-inset-bottom));
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}
	.sheet-title {
		padding: 0.6rem 0.25rem 0.5rem;
		font-weight: 700;
		font-size: 0.95rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink, var(--mp-text));
	}
	.sheet > button,
	.sheet > a {
		display: block;
		width: 100%;
		text-align: left;
		padding: 0.85rem 0.5rem;
		border: none;
		border-radius: 12px;
		background: transparent;
		color: var(--ink, var(--mp-text));
		font: 500 1rem var(--sans, var(--ui-font));
		text-decoration: none;
		cursor: pointer;
	}
	.sheet > button:active,
	.sheet > a:active {
		background: var(--t2, var(--mp-bg-hover));
	}
	.sheet > .danger {
		color: var(--mp-red);
	}
	.sheet > .cancel {
		margin-top: 0.35rem;
		text-align: center;
		font-weight: 600;
		background: var(--card, var(--mp-bg-subtle));
	}
	.sheet .side-card {
		margin-bottom: 0.5rem;
	}

	@media (max-width: 820px) {
		.show-sm,
		.star-dot {
			display: inline-block;
		}
		.sidebar,
		.tb-controls,
		.card-acts,
		.lr-meta {
			display: none;
		}
		.workspace {
			padding: 0 0.75rem;
		}
		.content {
			padding: 0.25rem 0 calc(7rem + env(safe-area-inset-bottom));
			gap: 0.6rem;
		}
		.crumb-title {
			font-size: 1.45rem;
		}
		.crumb-btn {
			font-size: 0.95rem;
		}
		.section-label {
			display: none;
		}
		.folder-grid {
			grid-template-columns: 1fr;
			gap: 0.4rem;
		}
		.folder-card {
			flex-direction: row;
			align-items: center;
			padding: 0.35rem 0.35rem 0.35rem 0.9rem;
			border-radius: 16px;
		}
		.folder-open {
			flex: 1;
			padding: 0.4rem 0;
		}
		.list-row {
			flex-wrap: nowrap;
			padding: 0.35rem 0.35rem 0.35rem 0.75rem;
			border-radius: 16px;
		}
		.folder-card:hover,
		.list-row:hover {
			transform: none;
			box-shadow: none;
		}
		.lr-main {
			padding: 0.3rem 0;
		}
		.lr-sub {
			display: block;
			font-family: var(--ui-font);
			font-size: 0.72rem;
			font-weight: 400;
			color: var(--mp-text-faint);
		}
		.more-btn {
			display: inline-flex;
			align-items: center;
			justify-content: center;
			flex-shrink: 0;
			width: 2.6rem;
			height: 2.6rem;
			border: none;
			border-radius: 999px;
			background: transparent;
			color: var(--mp-text-muted);
			font-size: 1.3rem;
			line-height: 1;
			cursor: pointer;
		}
		.more-btn:active {
			background: var(--t2, var(--mp-bg-hover));
		}
		/* Shared view rows stack: name on top, details and Copy / Revoke below. */
		.shares-rows .list-row {
			flex-wrap: wrap;
			row-gap: 0.3rem;
			padding: 0.55rem 0.6rem 0.55rem 0.75rem;
		}
		.shares-rows .lr-main {
			flex-basis: 100%;
		}
		.shares-rows .lr-meta {
			display: flex;
			flex: 1;
		}
		.shares-rows .lr-meta .sm-btn:first-of-type {
			margin-left: auto;
		}
		.section-label.keep {
			display: block;
		}
		.toast {
			position: fixed;
			left: 0.75rem;
			right: 0.75rem;
			bottom: calc(5rem + env(safe-area-inset-bottom));
			z-index: 60;
			box-shadow: 0 10px 30px -12px rgba(0, 0, 0, 0.4);
		}
		.empty-box {
			padding: 2rem 1rem;
		}
		.mnav {
			display: flex;
			position: fixed;
			left: 0;
			right: 0;
			bottom: 0;
			z-index: 40;
			padding: 0.35rem 0.5rem calc(0.35rem + env(safe-area-inset-bottom));
			background: color-mix(in srgb, var(--b-bg, var(--mp-bg)) 94%, transparent);
			backdrop-filter: blur(10px);
			border-top: 1px solid var(--line, var(--mp-border));
		}
		.mnav button {
			flex: 1;
			position: relative;
			padding: 0.7rem 0.2rem;
			border: none;
			border-radius: 999px;
			background: transparent;
			color: var(--mp-text-muted);
			font: 600 0.78rem var(--sans, var(--ui-font));
			cursor: pointer;
		}
		.mnav button.active {
			background: var(--t2, var(--mp-bg-subtle));
			color: var(--ink, var(--mp-text));
		}
		.mnav-dot {
			position: absolute;
			top: 0.45rem;
			right: 22%;
			width: 6px;
			height: 6px;
			border-radius: 50%;
			background: var(--mp-orange);
		}
		.fab {
			display: flex;
			align-items: center;
			justify-content: center;
			position: fixed;
			right: 1rem;
			bottom: calc(4.6rem + env(safe-area-inset-bottom));
			z-index: 45;
			width: 3.5rem;
			height: 3.5rem;
			border: none;
			border-radius: 999px;
			background: var(--grad, var(--mp-btn-bg));
			color: #fff;
			font-size: 1.8rem;
			line-height: 1;
			box-shadow: 0 12px 28px -10px rgba(42, 34, 51, 0.55);
			cursor: pointer;
		}
		:global([data-theme='dark']) .fab {
			color: #1a1320;
		}
		.fab:disabled {
			opacity: 0.5;
		}
	}
</style>
