<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import SiteBar from '../../lib/bloom/SiteBar.svelte';
	import AccountDevicesModal from '../../lib/cosmo/AccountDevicesModal.svelte';
	import ConvertModal from '../../lib/cosmo/ConvertModal.svelte';
	import Dialog from '../../lib/cosmo/Dialog.svelte';
	import DuplicatesDialog from '../../lib/cosmo/DuplicatesDialog.svelte';
	import VersionsDialog from '../../lib/cosmo/VersionsDialog.svelte';
	import DoorNote from '../../lib/cosmo/DoorNote.svelte';
	import DriveAuthGate from '../../lib/cosmo/DriveAuthGate.svelte';
	import FileList, { type Item } from '../../lib/cosmo/FileList.svelte';
	import HowFar from '../../lib/cosmo/HowFar.svelte';
	import LinkList from '../../lib/cosmo/LinkList.svelte';
	import KeyModal from '../../lib/cosmo/KeyModal.svelte';
	import { placeHere } from '../../lib/cosmo/places.svelte';
	import Menu from '../../lib/cosmo/Menu.svelte';
	import FolderTree from '../../lib/cosmo/drive/FolderTree.svelte';
	import SideCards from '../../lib/cosmo/drive/SideCards.svelte';
	import { driveAction, fileUrl, folderPaths, highlightParts, pastedFile, type SharedClipboard, type DriveFile, type DriveFolder, type Storage, type Twin } from '../../lib/cosmo/drive/api';
	import { RigJobs, rigOpFor, type RigOp } from '../../lib/cosmo/drive/rigJobs.svelte';
	import { uploads, type Batch } from '../../lib/cosmo/drive/uploads.svelte';
	import { asker } from '../../lib/search/asker.svelte';
	import { summarize } from '../../lib/cosmo/folderSummary';
	import { PRESETS, isToolKey, type KeyRow, type KeyTarget, type Preset } from '../../lib/cosmo/keys';
	import FileIcon from '../../lib/cosmo/rig/FileIcon.svelte';
	import FilePreview from '../../lib/cosmo/rig/FilePreview.svelte';
	import OutsideSwitch from '../../lib/cosmo/rig/OutsideSwitch.svelte';
	import RigGate from '../../lib/cosmo/rig/RigGate.svelte';
	import RigView from '../../lib/cosmo/rig/RigView.svelte';
	import TreeNode from '../../lib/cosmo/rig/TreeNode.svelte';
	import { bytes, count, fromHash, toHash, when, type Place, type RigPlace, type SortKey } from '../../lib/cosmo/rig/paths';
	import { loadEntries, loadPlaces } from '../../lib/cosmo/rig/rigApi';
	import AskView from '../../lib/search/AskView.svelte';
	import LectureDialog from '../../lib/notes/LectureDialog.svelte';
	import LectureBatchDialog from '../../lib/notes/LectureBatchDialog.svelte';
	import NotePages from '../../lib/notes/NotePages.svelte';
	import NotesView from '../../lib/notes/NotesView.svelte';
	import { convertedName, mediaKindOf } from '../../lib/studio/convertFile';
	import { api as notesApi, type NoteHref } from '../../lib/notes/client';
	import '../../lib/cosmo/view.css';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const access = $derived(data.access);

	// ---------------------------------------------------------------- who
	let authChecked = $state(false);
	let isOwner = $state(false);
	let user = $state<{ username: string; email: string } | null>(null);
	let oauth = $state({ google: true, github: true });
	let accounts = $state<'' | 'pair' | 'accounts' | 'devices'>('');
	let pairCode = $state('');

	async function checkAuth() {
		const d = await fetch('/api/auth?action=me', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({}));
		isOwner = !!d.isOwner;
		user = d.user ?? null;
		// Google and GitHub only send people back to peckhamr.com, so over Tailscale devices are paired.
		oauth = access.via === 'tailnet' ? { google: false, github: false } : (d.oauthConfigured ?? oauth);
		authChecked = true;
	}
	async function signedIn() {
		await checkAuth();
		await invalidateAll();
		if (isOwner) await start();
	}
	async function approvePair() {
		try {
			const res = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'pair_approve', code: pairCode }) });
			const d = await res.json();
			if (!d.ok) throw new Error(d.error || 'Pairing failed');
			toast(`${d.device_label || 'The device'} is signed in`, 'ok');
			dropPair();
		} catch (err) {
			toast((err as Error).message, 'err');
		}
	}
	function dropPair() {
		pairCode = '';
		const u = new URL(location.href);
		u.searchParams.delete('pair');
		history.replaceState(history.state, '', u);
	}

	// ---------------------------------------------------------------- where
	/** What's on screen. A file's address opens its preview over whatever was there. */
	let place = $state.raw<Exclude<Place, { at: 'file' }>>({ at: 'drive', folder: '' });
	const go = (p: Place) => {
		drawer = false;
		if (location.hash === toHash(p) || (toHash(p) === '#' && !location.hash)) void arrive();
		else location.hash = toHash(p);
	};
	async function arrive() {
		const to = fromHash(location.hash);
		if (to.at === 'file') {
			spot = to.spot ?? 0;
			const here = files.find((f) => f.id === to.id);
			if (here) return void (preview = here);
			const d = await fetch(`/cosmo/api?action=locate&id=${encodeURIComponent(to.id)}`).then((r) => r.json()).catch(() => null);
			if (!d?.ok) {
				toast(d?.error || 'Couldn’t find that file', 'err');
				return go({ at: 'drive', folder: '' });
			}
			place = { at: 'drive', folder: d.folder_id };
			query = '';
			await load();
			preview = files.find((f) => f.id === to.id) ?? null;
			return;
		}
		stepped = false;
		const same = to.at === place.at && toHash(to) === toHash(place);
		preview = null;
		if (same && loaded) return;
		place = to;
		picked.clear();
		query = '';
		if (!elsewhere) {
			folders = [];
			files = [];
			await load();
		}
	}

	// ---------------------------------------------------------------- the drive
	let folders = $state.raw<DriveFolder[]>([]);
	let files = $state.raw<DriveFile[]>([]);
	let allFolders = $state.raw<Array<{ id: string; parent_id: string; name: string }>>([]);
	let crumbs = $state.raw<Array<{ id: string; name: string }>>([]);
	let folderShared = $state(false);
	let keys = $state.raw<KeyRow[]>([]);
	let storage = $state.raw<Storage>({ used_bytes: 0, file_count: 0, trash_count: 0, quota_bytes: 0 });
	let clipboard = $state.raw<SharedClipboard>({ text: '', updated_at: 0 });
	let loading = $state(false);
	let loaded = $state(false);
	let failed = $state('');
	let query = $state('');
	let asked = 0;

	const folder = $derived(place.at === 'drive' ? place.folder : '');
	/** Not the drive: the rig's disks and the notes bring their own list. */
	const inNotes = $derived(place.at === 'notes' || place.at === 'ask' || place.at === 'pages');
	const elsewhere = $derived(place.at === 'rig' || inNotes);
	const searching = $derived(!!query.trim() && !elsewhere && place.at !== 'shared');
	const inTrash = $derived(place.at === 'trash' && !searching);

	async function load(quiet = false) {
		if (!isOwner || elsewhere) return;
		const mine = ++asked;
		if (!quiet) loading = true;
		try {
			if (place.at === 'shared') await loadKeys();
			const params = new URLSearchParams({ action: 'list', view: place.at === 'shared' ? 'drive' : place.at });
			if (folder) params.set('folder_id', folder);
			if (searching) params.set('q', query.trim());
			const res = await fetch(`/cosmo/api?${params}`, { cache: 'no-store' });
			if (res.status === 401 || res.status === 403) return void (isOwner = false);
			const d = await res.json();
			if (mine !== asked) return; // a newer question is already on its way
			if (!d.ok) throw new Error(d.error || d.message || 'Cosmo didn’t answer');
			failed = '';
			folders = d.folders ?? [];
			files = d.files ?? [];
			allFolders = d.all_folders ?? [];
			crumbs = d.breadcrumbs ?? [];
			folderShared = !!d.folder_share_token;
			twins = d.same ?? {};
			if (d.storage) storage = d.storage;
			if (d.clipboard) clipboard = d.clipboard;
			// Changed, moved or gone since it was opened.
			if (preview) preview = files.find((f) => f.id === preview!.id) ?? (quiet ? preview : null);
			loaded = true;
		} catch (err) {
			if (mine === asked && !quiet) failed = err instanceof TypeError ? 'Can’t reach Cosmo. The rig may be off or restarting.' : (err as Error).message;
		} finally {
			if (mine === asked) loading = false;
		}
	}
	async function loadKeys() {
		const d = await fetch('/cosmo/api?action=keys', { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
		if (d?.ok) keys = d.keys ?? [];
	}
	/** The search as a question for the rig's model, over the notes too. */
	function askIt() {
		asker.begin('');
		asker.ask(query);
		go({ at: 'ask', id: asker.id });
	}
	const askAbout = (id: string) => go({ at: 'ask', about: `${isFolder(id) ? 'folder' : 'file'}:${id}` });
	let typing: ReturnType<typeof setTimeout>;
	function onSearch() {
		clearTimeout(typing);
		typing = setTimeout(() => {
			picked.clear();
			void load();
		}, 220);
	}

	// ---------------------------------------------------------------- the list
	let sortKey = $state<SortKey>('mtime');
	let sortUp = $state(false);
	let grid = $state(false);
	const picked = new SvelteSet<string>();
	const byId = $derived(new Map<string, DriveFolder | DriveFile>([...folders, ...files].map((x) => [x.id, x])));
	const isFolder = (id: string) => id.startsWith('fld_');
	const paths = $derived(folderPaths(allFolders));
	const pathOf = (id: string) => (id ? (paths.find((p) => p.id === id)?.path ?? '') : 'My Drive');

	const items = $derived.by((): Item[] => [
		...folders.map((f) => ({
			key: f.id,
			entry: { name: f.name, type: 'dir' as const, size: 0, mtime: f.updated_at, mode: 0 },
			sub: searching ? `in ${pathOf(f.parent_id)}` : f.contents ? summarize(f.contents) : undefined,
			starred: !!f.starred,
			shared: !!f.share_token
		})),
		...files.map((f) => ({
			key: f.id,
			entry: { name: f.name, type: 'file' as const, size: f.size_bytes, mtime: f.updated_at, mode: 0 },
			sub: searching || place.at === 'recent' || place.at === 'starred' ? `in ${pathOf(f.folder_id)}` : undefined,
			starred: !!f.starred,
			shared: !!f.share_token,
			place: placeHere(f.id, f.place)
		}))
	]);
	const matchOf = (id: string) => byId.get(id) as DriveFile | undefined;
	const gridItems = $derived(grid ? [...items].sort((a, b) => Number(b.entry.type === 'dir') - Number(a.entry.type === 'dir') || b.entry.mtime - a.entry.mtime) : []);
	const summary = $derived([folders.length && count(folders.length, 'folder'), files.length && `${count(files.length, 'file')} (${bytes(files.reduce((n, f) => n + f.size_bytes, 0))})`].filter(Boolean).join(', '));

	let list = $state<ReturnType<typeof FileList>>();
	let preview = $state.raw<DriveFile | null>(null);
	/** Where the preview opens: a page, or a second of a recording. From its address (Ask's sources have one). */
	let spot = $state(0);

	function open(item: Item) {
		if (isFolder(item.key)) {
			if (inTrash) return toast('Restore it first to look inside', 'info');
			return go({ at: 'drive', folder: item.key });
		}
		const f = byId.get(item.key) as DriveFile;
		if (preview) {
			// Stepping through files: Back should leave the folder, not replay each one.
			history.replaceState(history.state, '', toHash({ at: 'file', id: f.id, spot: f.match_at }));
			spot = f.match_at ?? 0;
			preview = f;
		} else {
			stepped = true;
			// A search result opens where the words are.
			go({ at: 'file', id: f.id, spot: f.match_at });
		}
	}
	/** The open preview has its own step in the history, so closing it is going back. */
	let stepped = false;
	function closePreview() {
		preview = null;
		if (stepped) history.back();
		else history.replaceState(history.state, '', toHash(place));
	}
	function up() {
		if (place.at !== 'drive' || !folder) return;
		go({ at: 'drive', folder: crumbs.at(-2)?.id ?? '' });
	}

	// ---------------------------------------------------------------- doing things
	let menu = $state.raw<{ at: { x: number; y: number }; ids: string[] } | null>(null);
	let addMenu = $state.raw<{ x: number; y: number } | null>(null);
	let ask = $state.raw<{ kind: 'folder' } | { kind: 'rename'; id: string } | { kind: 'move'; ids: string[] } | { kind: 'delete'; ids: string[] } | { kind: 'empty' } | null>(null);
	let answer = $state('');
	let keyDialog = $state.raw<{ target: KeyTarget; preset: Preset; pickFolder: boolean; editing: KeyRow | null } | null>(null);
	let converting = $state.raw<DriveFile | null>(null);
	let lecture = $state.raw<DriveFile | null>(null);
	let lectureBatch = $state.raw<{ id: string; name: string } | null>(null);
	const makeNotes = (id: string) => (lectureBatch = { id, name: pathOf(id).split('/').pop() || 'this folder' });
	/** Files here that are somewhere else in Cosmo too, and where. */
	let twins = $state.raw<Record<string, Twin[]>>({});
	const copies = $derived(files.filter((f) => twins[f.id]));
	let sorting = $state(false);
	/** The file whose earlier versions are shown. */
	let versionsOf = $state.raw<DriveFile | null>(null);
	const dialogOpen = $derived(!!(menu || addMenu || ask || keyDialog || converting || lecture || accounts || sorting || versionsOf));

	const nameOf = (id: string) => byId.get(id)?.name ?? allFolders.find((f) => f.id === id)?.name ?? '';
	const what = (ids: string[]) => (ids.length === 1 ? `"${nameOf(ids[0])}"` : `${ids.length} items`);
	const target = (id: string) => ({ target_type: isFolder(id) ? 'folder' : 'file', id });

	/** Do it for each, then show the result even if one of them failed. */
	async function each(ids: string[], body: (id: string) => Record<string, unknown>, done: string) {
		try {
			for (const id of ids) await driveAction(body(id));
			toast(done, 'ok');
		} catch (err) {
			toast((err as Error).message, 'err');
		}
		picked.clear();
		await load(true);
	}
	const star = (ids: string[], on: boolean) => each(ids, (id) => ({ action: 'star', ...target(id), starred: on }), on ? 'Starred' : 'Star removed');
	async function trash(ids: string[]) {
		if (preview && ids.includes(preview.id)) closePreview();
		await each(ids, (id) => ({ action: 'trash', ...target(id) }), `Moved ${what(ids)} to the trash`);
	}
	const restore = (ids: string[]) => each(ids, (id) => ({ action: 'restore', ...target(id) }), `Restored ${what(ids)}`);

	function download(ids: string[]) {
		const url = ids.length === 1 && !isFolder(ids[0]) ? fileUrl({ id: ids[0] }, true) : `/cosmo/api?${new URLSearchParams([['action', 'zip'], ...ids.map((id) => ['id', id])])}`;
		if (url.length > 8000) return toast('That’s too many to pick one by one. Download the folder they’re in instead.', 'info');
		const a = document.createElement('a');
		a.href = url;
		a.download = '';
		a.click();
	}
	function begin(kind: NonNullable<typeof ask>) {
		answer = kind.kind === 'rename' ? nameOf(kind.id) : kind.kind === 'move' ? folder : '';
		ask = kind;
	}
	async function submit() {
		if (!ask) return;
		const a = ask;
		if (a.kind === 'folder') {
			await driveAction({ action: 'create_folder', name: answer.trim() || 'New Folder', parent_id: folder });
			if (place.at !== 'drive') go({ at: 'drive', folder: '' });
		} else if (a.kind === 'rename') {
			if (!answer.trim()) throw new Error('It needs a name');
			await driveAction({ action: 'rename', ...target(a.id), name: answer.trim() });
		} else if (a.kind === 'move') {
			for (const id of a.ids) await driveAction({ action: 'move', ...target(id), target_folder_id: answer });
			toast(`Moved ${what(a.ids)}`, 'ok');
		} else if (a.kind === 'delete') {
			for (const id of a.ids) await driveAction({ action: 'delete_forever', ...target(id) });
			toast('Deleted for good', 'ok');
		} else await driveAction({ action: 'empty_trash' });
		picked.clear();
		await load(true);
	}
	/** Folders something can move into: not itself, nor anything inside it. */
	const destinations = $derived.by(() => {
		if (ask?.kind !== 'move') return [];
		const no = new Set(ask.ids);
		for (let grew = true; grew; ) {
			grew = false;
			for (const f of allFolders) if (!no.has(f.id) && no.has(f.parent_id)) grew = !!no.add(f.id);
		}
		return paths.filter((p) => !no.has(p.id));
	});

	function share(id: string, preset: Preset = 'view') {
		keyDialog = { target: { type: id && !isFolder(id) ? 'file' : 'folder', id, name: id ? nameOf(id) : 'My Drive' }, preset, pickFolder: preset === 'upload', editing: null };
		void loadKeys();
	}
	const newApiKey = () => (keyDialog = { target: { type: 'folder', id: '', name: 'My Drive' }, preset: 'tex_api', pickFolder: true, editing: null });
	const editKey = (k: KeyRow) => (keyDialog = { target: { type: k.target_type, id: k.target_id, name: k.target_name }, preset: isToolKey(k) ? 'tex_api' : 'view', pickFolder: false, editing: k });

	const canConvert = (f: DriveFile) => mediaKindOf(f.mime_type, f.name) !== null;
	const canStudio = (f: DriveFile) => canConvert(f) || f.mime_type === 'application/pdf' || /\.pdf$/i.test(f.name);
	const canMark = (f: DriveFile) => mediaKindOf(f.mime_type, f.name) === 'image';
	const studioUrl = (f: DriveFile) => `/studio/?cosmo=${encodeURIComponent(f.id)}${f.folder_id ? `&folder=${encodeURIComponent(f.folder_id)}` : ''}`;

	// ---------------------------------------------------------------- adding files
	let dragging = $state(0);
	let input = $state<HTMLInputElement>();
	const canAdd = $derived(isOwner && !elsewhere && place.at !== 'trash');
	/** Ask takes a photo with a question. */
	const canDrop = $derived(canAdd || (isOwner && place.at === 'ask'));
	const canReadClipboard = typeof navigator !== 'undefined' && typeof navigator.clipboard?.read === 'function';

	function upload(chosen: Iterable<File> | null | undefined) {
		const files = [...(chosen ?? [])];
		if (input) input.value = '';
		if (!files.length) return;
		uploads.add(files, folder);
		if (place.at !== 'drive') go({ at: 'drive', folder: '' });
	}
	async function uploaded({ sent, failed, cancelled }: Batch) {
		if (failed.length) toast(`Couldn’t upload ${failed.length === 1 ? failed[0].name : `${failed.length} files, such as ${failed[0].name}`}: ${failed[0].error}`, 'err');
		else if (sent.length) toast(`Uploaded ${count(sent.length, 'file')}`, 'ok');
		else if (cancelled) toast('Upload cancelled', 'info');
		await load(true);
	}
	const timeLeft = (sec: number) => (sec < 60 ? 'less than a minute left' : sec < 5400 ? `${Math.round(sec / 60)} min left` : `${(sec / 3600).toFixed(1)} hours left`);
	/** Dropped or pasted. */
	const given = (files: File[]) => (place.at === 'ask' ? void asker.attach(files.find((f) => f.type.startsWith('image/')) ?? files[0]) : upload(files));
	function onPaste(e: ClipboardEvent) {
		if (!canDrop || dialogOpen || !e.clipboardData?.files.length) return;
		// In a text box, plain text goes where it was meant to.
		if ((e.target as HTMLElement).matches?.('input, textarea') && e.clipboardData.getData('text/plain')) return;
		e.preventDefault();
		given([...e.clipboardData.files].map((f) => pastedFile(f, f.name)));
	}
	async function pasteImage() {
		try {
			const out: File[] = [];
			for (const item of await navigator.clipboard.read()) {
				const type = item.types.find((t) => t.startsWith('image/'));
				if (type) out.push(pastedFile(await item.getType(type)));
			}
			if (out.length) upload(out);
			else toast('There’s no image on the clipboard', 'info');
		} catch {
			toast('The browser blocked the clipboard. Long-press a text box and paste there instead.', 'err');
		}
	}

	// ---------------------------------------------------------------- the rest
	const jobs = new RigJobs();
	let disks = $state.raw<RigPlace[]>([]);
	let drawer = $state(false);
	let phone = $state(false);
	let message = $state.raw<{ text: string; kind: string } | null>(null);
	let messageTimer: ReturnType<typeof setTimeout>;
	function toast(text: string, kind: 'ok' | 'err' | 'info' = 'info') {
		message = { text, kind };
		clearTimeout(messageTimer);
		messageTimer = setTimeout(() => (message = null), kind === 'err' ? 6000 : 3500);
	}

	/** Read a file on the rig and put the words next to it. */
	async function readOnRig(f: DriveFile, op: RigOp) {
		if (!jobs.online) toast('The rig isn’t taking jobs right now. This one waits until it does.', 'info');
		try {
			const { text } = await jobs.run(f, op, f.folder_id);
			toast(text.trim() ? `The text of "${f.name}" is next to it` : `There were no words in "${f.name}"`, 'ok');
		} catch (err) {
			toast(`${f.name}: ${(err as Error).message}`, 'err');
		}
		await load(true);
	}

	/** Video and audio, from Convert. Subtitles come with a transcript, so those are saved from its answer. */
	async function convertOnRig(f: DriveFile, format: string, options: Record<string, string>) {
		if (format === 'txt') return readOnRig(f, 'transcribe');
		try {
			if (format === 'srt' || format === 'vtt') {
				const words = (await jobs.run(f, 'transcribe'))[format];
				if (!words.trim()) throw new Error('there were no words in it');
				const name = convertedName(f.name, format, files.filter((x) => x.folder_id === f.folder_id).map((x) => x.name));
				uploads.add([new File([words], name, { type: 'text/plain' })], f.folder_id);
			} else await jobs.run(f, 'convert', f.folder_id, { format, options });
			toast(`"${f.name}" as ${format.toUpperCase()} is next to it`, 'ok');
		} catch (err) {
			toast(`${f.name}: ${(err as Error).message}`, 'err');
		}
		await load(true);
	}

	const JOB_WORDS = { ocr: 'Reading', transcribe: 'Transcribing', convert: 'Converting', lecture: 'Making notes from' } as const;
	/** Lecture notes take an hour or so; the job is remembered, so the page can be closed meanwhile. */
	/** Transcripts for every recording in a folder, for search and Ask. */
	async function transcribeAll(folder: { id: string; name: string }) {
		menu = null;
		try {
			const d = await notesApi<{ queuing: string[]; skipped: Array<{ name: string; why: string }> }>({}, { action: 'recording_batch', folder: folder.id, op: 'transcribe' });
			toast(d.queuing.length ? `${d.queuing.length} recording${d.queuing.length === 1 ? '' : 's'} in ${folder.name} in line to be transcribed, after everything else on the rig.` : `Every recording in ${folder.name} has a transcript, or one on the way.`, 'ok');
		} catch (err) {
			toast((err as Error).message, 'err');
		}
	}

	async function makingNotes(id: string, name: string) {
		if (!jobs.online) toast('The rig isn’t taking jobs right now. This one waits until it does.', 'info');
		try {
			const { note } = await jobs.follow(id, name, 'lecture');
			toast(`The notes from "${name}" are in ${note.replace(/^classes\//, '')}`, 'ok');
		} catch (err) {
			toast(`${name}: ${(err as Error).message}`, 'err');
		}
	}

	async function start() {
		await arrive();
		await jobs.check();
		for (const j of jobs.remembered()) void makingNotes(j.id, j.name);
	}
	$effect(() => {
		if (access.allowed) loadPlaces().then((p) => (disks = p), (err) => toast(err.message, 'err'));
	});
	$effect(() => {
		try {
			localStorage.setItem('cosmo-list', JSON.stringify({ sortKey, sortUp, grid }));
		} catch {
			// private window
		}
	});
	onMount(() => {
		try {
			const s = JSON.parse(localStorage.getItem('cosmo-list') ?? '{}');
			if (['name', 'size', 'mtime', 'kind'].includes(s.sortKey)) ({ sortKey, sortUp, grid } = { sortKey: s.sortKey, sortUp: !!s.sortUp, grid: !!s.grid });
		} catch {
			// private window, or nothing saved
		}
		const q = page.url.searchParams;
		pairCode = (q.get('pair') ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
		// /cosmo?access (from /status): the list of everything that can get in.
		if (q.has('access')) accounts = 'devices';
		// Older addresses: ?folder=, ?file= (Ctrl+K, notifications) and ?rig.
		if (!location.hash || location.hash === '#') {
			const old: Place | null = q.get('file') ? { at: 'file', id: q.get('file')! } : q.get('folder') ? { at: 'drive', folder: q.get('folder')! } : q.has('rig') ? { at: 'rig', path: '' } : null;
			if (old) history.replaceState(history.state, '', `${location.pathname}${pairCode ? `?pair=${pairCode}` : ''}${toHash(old)}`);
		}
		void checkAuth().then(() => (isOwner ? start() : undefined));

		const mq = matchMedia('(max-width: 860px)');
		const sized = () => (phone = mq.matches);
		sized();
		mq.addEventListener('change', sized);
		const onHash = () => isOwner && void arrive();
		addEventListener('hashchange', onHash);
		uploads.onDone = (b) => void uploaded(b);
		const poll = setInterval(() => {
			if (!isOwner || document.visibilityState !== 'visible') return;
			void jobs.check();
			if (!loading) void load(true);
		}, 12_000);
		return () => {
			uploads.onDone = null;
			clearInterval(poll);
			mq.removeEventListener('change', sized);
			removeEventListener('hashchange', onHash);
		};
	});

	let searchBox = $state<HTMLInputElement | null>(null);
	function onKey(e: KeyboardEvent) {
		if (dialogOpen || elsewhere || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
		if (e.key === 'Escape') {
			if (drawer) drawer = false;
			else if (preview) closePreview();
			else if (picked.size) picked.clear();
			else if (query) {
				query = '';
				void load();
			} else return;
		} else if ((e.target as HTMLElement).matches?.('input, select, textarea')) return;
		else if (e.key === '/') searchBox?.focus();
		else if (e.key === 'Delete' && picked.size && !inTrash) void trash([...picked]);
		else if (e.key === 'F2' && picked.size === 1) begin({ kind: 'rename', id: [...picked][0] });
		else return;
		e.preventDefault();
	}

	const TITLES = { recent: 'Recent', starred: 'Starred', shared: 'Links and keys', trash: 'Trash', notes: 'Notes', ask: 'Ask', pages: 'Photos of pages' } as const;
	const NOTES = [
		['notes', 'Notes'],
		['ask', 'Ask'],
		['pages', 'Photos of pages']
	] as const;
	const noteHref: NoteHref = (note, heading) => toHash({ at: 'notes', note, heading });
	const NAV = [
		['recent', 'Recent'],
		['starred', 'Starred'],
		['shared', 'Links and keys'],
		['trash', 'Trash']
	] as const;
	const title = $derived(place.at === 'rig' ? place.path.split('/').pop() || 'Rig' : place.at === 'drive' ? (crumbs.at(-1)?.name ?? 'Cosmo') : TITLES[place.at]);
</script>

<svelte:head><title>{title}</title></svelte:head>
<svelte:window onkeydown={onKey} />
<svelte:document onpaste={onPaste} />

{#snippet addItems()}
	<button type="button" role="menuitem" onclick={() => input?.click()}>Upload files</button>
	{#if canReadClipboard}<button type="button" role="menuitem" onclick={pasteImage}>Paste image</button>{/if}
	<a role="menuitem" href="/cosmo/capture/">Capture to the Inbox</a>
	<button type="button" role="menuitem" onclick={() => begin({ kind: 'folder' })}>New folder</button>
	<button type="button" role="menuitem" onclick={() => share(folder, 'upload')}>Link for others to upload here</button>
{/snippet}

<div
	class="app"
	class:gate={authChecked && !isOwner}
	role="region"
	aria-label="Cosmo"
	ondragenter={(e) => canDrop && e.dataTransfer?.types.includes('Files') && dragging++}
	ondragleave={() => dragging && dragging--}
	ondragover={(e) => canDrop && e.preventDefault()}
	ondrop={(e) => {
		dragging = 0;
		if (!canDrop || !e.dataTransfer?.files.length) return;
		e.preventDefault();
		given([...e.dataTransfer.files]);
	}}
>
	<SiteBar title="Cosmo" accent="drive" flush>
		{#if isOwner}
			<button type="button" class="bar-btn menu-btn" onclick={() => (drawer = !drawer)} aria-expanded={drawer}>Menu</button>
			<button type="button" class="bar-btn" onclick={() => (accounts = 'pair')}>{phone ? 'Account' : `${user?.username || 'Account'} and devices`}</button>
		{/if}
	</SiteBar>
	<input bind:this={input} type="file" multiple hidden onchange={(e) => upload(e.currentTarget.files)} />

	{#if !authChecked}
		<p class="cv-msg">Checking who you are…</p>
	{:else if !isOwner}
		<DriveAuthGate nextPath={pairCode ? `/cosmo?pair=${pairCode}` : '/cosmo'} deniedEmail={user?.email || user?.username || ''} oauthConfigured={oauth} onAuthenticated={signedIn} />
	{:else}
		<DoorNote />
		<div class="work">
			{#if drawer}<button type="button" class="shade" aria-label="Close the menu" onclick={() => (drawer = false)}></button>{/if}
			<aside class:open={drawer}>
				<div class="add">
					<button type="button" class="cv-btn main" onclick={(e) => { const b = e.currentTarget.getBoundingClientRect(); drawer = false; addMenu = { x: b.left, y: b.bottom + 4 }; }}>Add</button>
				</div>
				<div class="scroll">
					<nav aria-label="Cosmo">
						<button type="button" class="nav" class:here={place.at === 'drive' && !folder} onclick={() => go({ at: 'drive', folder: '' })}>My Drive</button>
						<FolderTree folders={allFolders} depth={0.6} current={folder} open={(id) => go({ at: 'drive', folder: id })} />
						{#each NAV as [at, label] (at)}
							<button type="button" class="nav" class:here={place.at === at} onclick={() => go({ at })}>{label}{#if at === 'trash' && storage.trash_count}<span>{storage.trash_count}</span>{/if}</button>
						{/each}
					</nav>
					<nav aria-label="Class notes">
						{#each NOTES as [at, label] (at)}
							<button type="button" class="nav" class:here={place.at === at} onclick={() => go({ at })}>{label}</button>
						{/each}
					</nav>
					<nav aria-label="The rig's disks">
						<button type="button" class="nav" class:here={place.at === 'rig' && !place.path} onclick={() => go({ at: 'rig', path: '' })}>The rig</button>
						{#if access.allowed}
							<ul>
								{#each disks.filter((d) => d.online) as d (d.path)}
									<TreeNode path={d.path} label={d.label} depth={0.6} current={place.at === 'rig' ? place.path : ''} hidden={false} load={loadEntries} open={(path) => go({ at: 'rig', path })} />
								{/each}
							</ul>
						{/if}
					</nav>
					{#if place.at === 'rig' && (access.allowed || access.openUntil)}<OutsideSwitch openUntil={access.openUntil} via={access.via} />{/if}
					<SideCards {storage} {clipboard} {toast} />
				</div>
			</aside>

			{#if place.at === 'rig'}
				{#if access.allowed}<RigView path={place.path} places={disks} {toast} />{:else}<RigGate needs={access.needs} tailnetUrl={access.tailnetUrl} />{/if}
			{:else if place.at === 'notes'}
				<NotesView path={place.note} heading={place.heading} href={noteHref} home="#notes" mine={{ fileHref: (id, spot) => toHash({ at: 'file', id, spot }), askHref: (note) => toHash({ at: 'ask', about: `note:${note}` }), pagesHref: '#pages', onmake: makeNotes }}>
					{#snippet more()}
						<div class="note-tools"><a class="cv-btn" href="#ask">Ask</a><a class="cv-btn" href="#pages">Photos of pages</a></div>
					{/snippet}
				</NotesView>
			{:else if place.at === 'ask'}
				<div class="cv"><AskView id={place.id} about={place.about} onid={(id) => location.replace(toHash({ at: 'ask', id }))} /></div>
			{:else if place.at === 'pages'}
				<div class="cv"><NotePages href={noteHref} {toast} /></div>
			{:else}
				<div class="cv" class:has-pane={!!preview}>
					<main class="cv-main">
						{#if pairCode}
							<div class="cv-job"><span>Sign in a new device with the code {pairCode.slice(0, 3)}-{pairCode.slice(3)}?</span><span class="row"><button type="button" onclick={approvePair}>Approve</button><button type="button" onclick={dropPair}>Dismiss</button></span></div>
						{/if}
						<div class="cv-tools">
							<nav class="cv-crumbs" aria-label="Folder">
								{#if searching}
									<h1>Results for "{query.trim()}"</h1>
								{:else if place.at === 'drive'}
									{#if folder}<button type="button" class="cv-up" onclick={up} aria-label="Up one folder" title="Up (Backspace)">↑</button>{/if}
									<ol>
										<li><button type="button" onclick={() => go({ at: 'drive', folder: '' })} aria-current={folder ? undefined : 'page'}>My Drive</button></li>
										{#each crumbs as c (c.id)}
											<li><button type="button" onclick={() => go({ at: 'drive', folder: c.id })} aria-current={c.id === folder ? 'page' : undefined}>{c.name}</button></li>
										{/each}
									</ol>
									{#if folder}
										<button type="button" class="cv-ghost" onclick={() => share(folder)}>{folderShared ? 'Shared' : 'Share'}</button>
										<button type="button" class="cv-ghost" onclick={() => askAbout(folder)}>Ask</button>
									{/if}
								{:else}
									<h1>{TITLES[place.at]}</h1>
								{/if}
							</nav>
							{#if place.at !== 'shared'}
								<form class="cv-search" role="search" onsubmit={(e) => (e.preventDefault(), load())}>
									<input bind:this={searchBox} bind:value={query} oninput={onSearch} type="search" placeholder="Search names and text inside" aria-label="Search Cosmo" autocapitalize="off" autocomplete="off" spellcheck="false" />
								</form>
							{/if}
							<div class="cv-acts">
								{#if place.at === 'shared'}
									<button type="button" class="cv-btn" onclick={() => share('', 'upload')}>New link</button>
									<button type="button" class="cv-btn" onclick={newApiKey}>New API key</button>
								{:else if inTrash}
									<button type="button" class="cv-btn danger" disabled={!items.length} onclick={() => begin({ kind: 'empty' })}>Empty the trash</button>
								{:else}
									<button type="button" class="cv-btn" aria-pressed={grid} onclick={() => (grid = !grid)}>{grid ? 'As a list' : 'As pictures'}</button>
								{/if}
							</div>
						</div>

						{#if uploads.now}
							<div class="cv-job up">
								<span>Uploading {uploads.of > 1 ? `${uploads.at} of ${uploads.of}: ` : ''}{uploads.now.name}{uploads.sent ? `, ${uploads.percent}%` : ''}{uploads.left ? `, ${timeLeft(uploads.left)}` : ''}</span>
								<button type="button" onclick={() => uploads.cancel()}>Cancel</button>
								<progress max="100" value={uploads.sent ? uploads.percent : undefined} aria-label="Upload progress"></progress>
							</div>
						{/if}
						{#each jobs.running as j (j.id)}
							<div class="cv-job"><span>{JOB_WORDS[j.op]} {j.name}: {j.state}</span><button type="button" onclick={() => jobs.cancel(j.id)}>Cancel</button></div>
						{/each}

						{#snippet nothing()}
							<p class="cv-msg">
								{#if failed}{failed}
								{:else if loading}Loading…
								{:else if searching}Nothing says "{query.trim()}".
								{:else if place.at === 'trash'}The trash is empty.
								{:else if place.at === 'starred'}Nothing starred yet.
								{:else if place.at === 'recent'}Nothing here yet.
								{:else}This folder is empty. Drop files here, paste an image, or use Add.{/if}
							</p>
						{/snippet}

						{#if place.at === 'shared'}
							<LinkList {keys} {toast} onchanged={() => void loadKeys()} onedit={editKey} />
						{:else if grid && !searching}
							<div class="cv-scroll">
								{#if gridItems.length}
									<ul class="grid">
										{#each gridItems as i (i.key)}
											{@const f = byId.get(i.key)}
											<li class:picked={picked.has(i.key)} oncontextmenu={(e) => { e.preventDefault(); menu = { at: { x: e.clientX, y: e.clientY }, ids: [i.key] }; }}>
												<button type="button" class="tile" onclick={(e) => { if (e.ctrlKey || e.metaKey) { if (!picked.delete(i.key)) picked.add(i.key); } else open(i); }}>
													<span class="thumb">
														{#if f && 'mime_type' in f && f.mime_type.startsWith('image/') && f.size_bytes < 25_000_000}<img src={fileUrl(f)} alt="" loading="lazy" />{:else}<FileIcon entry={i.entry} />{/if}
														{#if i.place}<span class="far"><HowFar place={i.place} /></span>{/if}
													</span>
													<span class="cap">{i.entry.name}</span>
													<span class="meta">{i.entry.type === 'dir' ? i.sub : `${bytes(i.entry.size)}, ${when(i.entry.mtime)}`}</span>
												</button>
												<button type="button" class="tile-more" aria-label="Actions for {i.entry.name}" onclick={(e) => { const b = e.currentTarget.getBoundingClientRect(); menu = { at: { x: b.right - 180, y: b.bottom }, ids: [i.key] }; }}>⋯</button>
											</li>
										{/each}
									</ul>
								{:else}{@render nothing()}{/if}
							</div>
						{:else}
							<FileList
								bind:this={list}
								bind:sortKey
								bind:sortUp
								{items}
								ranked={searching}
								{picked}
								tall={searching || place.at !== 'trash'}
								dim={loading}
								openKey={preview?.id}
								active={!dialogOpen}
								reset={toHash(place) + (searching ? query : '')}
								onopen={open}
								onmenu={(item, at) => (menu = { at, ids: picked.has(item.key) && picked.size > 1 ? [...picked] : [item.key] })}
								onup={up}
								empty={nothing}
							>
								{#snippet extra(item)}
									{@const m = searching ? matchOf(item.key) : undefined}
									{#if m?.match_snippet}<span class="hit">{#if m.match_place}<b>{m.match_place}</b>{/if}{#each highlightParts(m.match_snippet, query) as p}{#if p.hit}<mark>{p.t}</mark>{:else}{p.t}{/if}{/each}</span>{/if}
								{/snippet}
							</FileList>
						{/if}

						<div class="cv-status">
							{#if picked.size}
								{@const ids = [...picked]}
								<strong>{picked.size} selected</strong>
								{#if inTrash}
									<button type="button" class="cv-btn main" onclick={() => restore(ids)}>Restore</button>
									<button type="button" class="cv-btn danger" onclick={() => begin({ kind: 'delete', ids })}>Delete for good</button>
								{:else}
									<button type="button" class="cv-btn main" onclick={() => download(ids)}>Download</button>
									<button type="button" class="cv-btn" onclick={() => begin({ kind: 'move', ids })}>Move</button>
									<button type="button" class="cv-btn danger" onclick={() => trash(ids)}>Trash</button>
								{/if}
								<button type="button" class="cv-btn" onclick={() => picked.clear()}>Clear</button>
							{:else}
								<span>{place.at === 'shared' ? count(keys.length, 'link') : summary}</span>
								{#if searching}<button type="button" class="cv-aside" onclick={askIt}>Ask this as a question</button>{/if}
								{#if copies.length && place.at !== 'shared'}<button type="button" class="cv-aside" onclick={() => (sorting = true)}>{copies.length === 1 ? '1 is a copy' : `${copies.length} are copies`}</button>{/if}
							{/if}
						</div>
					</main>

					{#if preview}
						{@const p = preview}
						<div class="cv-pane">
							<FilePreview
								entry={{ name: p.name, type: 'file', size: p.size_bytes, mtime: p.updated_at, mode: 0 }}
								src={fileUrl(p)}
								where={pathOf(p.folder_id) || 'My Drive'}
								copies={p.folder_id ? `${pathOf(p.folder_id)}/${p.name}` : p.name}
								onclose={closePreview}
								onstep={(by) => list?.step(by)}
								at={spot}
							>
								{#snippet actions()}
									<button type="button" class="cv-btn main" onclick={() => download([p.id])}>Download</button>
									{#if !inTrash}
										{#if /\.md$/i.test(p.name) && /^Recipes(\/|$)/i.test(pathOf(p.folder_id))}<a class="cv-btn" href="/cosmo/recipes/?id={p.id}">As a recipe</a>{/if}
										<button type="button" class="cv-btn" onclick={() => share(p.id)}>Share</button>
										<button type="button" class="cv-btn" onclick={() => askAbout(p.id)}>Ask</button>
										{#if canMark(p)}<a class="cv-btn" href="{studioUrl(p)}&do=markup">Mark up</a>{/if}
										<button type="button" class="cv-btn" onclick={(e) => { const b = e.currentTarget.getBoundingClientRect(); menu = { at: { x: b.left, y: b.top - 260 }, ids: [p.id] }; }}>More</button>
									{/if}
								{/snippet}
							</FilePreview>
						</div>
					{/if}
				</div>
			{/if}
		</div>

		{#if canAdd && place.at !== 'shared' && !preview && !picked.size}<button type="button" class="fab" aria-label="Add files or a folder" onclick={() => (addMenu = { x: 0, y: 0 })}>+</button>{/if}
		<nav class="tabs" aria-label="Sections">
			<button type="button" class:here={place.at === 'drive'} onclick={() => go({ at: 'drive', folder: '' })}>Drive</button>
			<button type="button" class:here={inNotes} onclick={() => go({ at: 'notes' })}>Notes</button>
			<button type="button" class:here={place.at === 'shared'} onclick={() => go({ at: 'shared' })}>Links</button>
			<button type="button" class:here={place.at === 'rig'} onclick={() => go({ at: 'rig', path: '' })}>Rig</button>
			<button type="button" aria-expanded={drawer} onclick={() => (drawer = !drawer)}>Menu</button>
		</nav>
	{/if}

	{#if dragging}<div class="drop">{place.at === 'ask' ? 'Drop a photo to ask about it' : `Drop to add to ${folder ? nameOf(folder) : 'My Drive'}`}</div>{/if}
	{#if message}<div class="toast {message.kind}" role="status">{message.text}</div>{/if}
</div>

{#if addMenu}<Menu at={addMenu} title="Add to {folder ? nameOf(folder) : 'My Drive'}" onclose={() => (addMenu = null)}>{@render addItems()}</Menu>{/if}

{#if menu}
	{@const ids = menu.ids}
	{@const one = ids.length === 1 ? (byId.get(ids[0]) ?? (preview?.id === ids[0] ? preview : undefined)) : undefined}
	{@const file = one && 'mime_type' in one ? one : undefined}
	<Menu at={menu.at} title={what(ids)} onclose={() => (menu = null)}>
		{#if inTrash}
			<button type="button" role="menuitem" onclick={() => restore(ids)}>Restore</button>
			<button type="button" role="menuitem" class="danger" onclick={() => begin({ kind: 'delete', ids })}>Delete for good</button>
		{:else}
			{#if one && !file}<button type="button" role="menuitem" onclick={() => go({ at: 'drive', folder: one.id })}>Open</button>{/if}
			{#if file && file.id !== preview?.id}<button type="button" role="menuitem" onclick={() => go({ at: 'file', id: file.id })}>Preview</button>{/if}
			{#if file && (searching || place.at !== 'drive')}<button type="button" role="menuitem" onclick={() => go({ at: 'drive', folder: file.folder_id })}>Open its folder</button>{/if}
			<button type="button" role="menuitem" onclick={() => download(ids)}>{file ? 'Download' : 'Download as zip'}</button>
			{#if one}
				<button type="button" role="menuitem" onclick={() => askAbout(one.id)}>Ask about this</button>
				<button type="button" role="menuitem" onclick={() => share(one.id)}>Share</button>
				{#if !file}<button type="button" role="menuitem" onclick={() => share(one.id, 'upload')}>Link for others to upload here</button>{/if}
				{#if !file}
					<button type="button" role="menuitem" onclick={() => ((lectureBatch = { id: one.id, name: one.name }), (menu = null))}>Make lecture notes for every recording</button>
					<button type="button" role="menuitem" onclick={() => transcribeAll({ id: one.id, name: one.name })}>Transcribe every recording</button>
				{/if}
				{#if file && canMark(file)}<a role="menuitem" href="{studioUrl(file)}&do=markup">Mark up</a>{/if}
				{#if file && canConvert(file)}<button type="button" role="menuitem" onclick={() => (converting = file)}>Convert</button>{/if}
				{#if file && canStudio(file)}<a role="menuitem" href={studioUrl(file)}>Edit in Studio</a>{/if}
				{#if file && /\.tex$/i.test(file.name)}<a role="menuitem" href="/tex/?file={file.id}">Edit in TeX</a>{/if}
				{#if file && rigOpFor(file)}
					{@const op = rigOpFor(file)!}
					<button type="button" role="menuitem" onclick={() => readOnRig(file, op)}>{op === 'ocr' ? 'Write out its text' : 'Transcribe'}</button>
					{#if op === 'transcribe'}<button type="button" role="menuitem" onclick={() => (lecture = file)}>Make lecture notes</button>{/if}
				{/if}
				{#if file}<button type="button" role="menuitem" onclick={() => (versionsOf = file)}>Earlier versions</button>{/if}
				<hr />
				<button type="button" role="menuitem" onclick={() => star(ids, !one.starred)}>{one.starred ? 'Remove the star' : 'Star'}</button>
				<button type="button" role="menuitem" onclick={() => begin({ kind: 'rename', id: one.id })}>Rename</button>
			{/if}
			<button type="button" role="menuitem" onclick={() => begin({ kind: 'move', ids })}>Move</button>
			<button type="button" role="menuitem" class="danger" onclick={() => trash(ids)}>Move to the trash</button>
		{/if}
	</Menu>
{/if}

{#if ask}
	<Dialog
		title={ask.kind === 'folder' ? 'New folder' : ask.kind === 'rename' ? 'Rename' : ask.kind === 'move' ? `Move ${what(ask.ids)}` : ask.kind === 'delete' ? `Delete ${what(ask.ids)} for good?` : 'Empty the trash?'}
		confirm={{ folder: 'Create', rename: 'Rename', move: 'Move', delete: 'Delete', empty: 'Empty' }[ask.kind]}
		danger={ask.kind === 'delete' || ask.kind === 'empty'}
		onsubmit={submit}
		onclose={() => (ask = null)}
	>
		{#if ask.kind === 'folder' || ask.kind === 'rename'}
			<input type="text" aria-label="Name" bind:value={answer} placeholder="Name" />
		{:else if ask.kind === 'move'}
			<select aria-label="Into" bind:value={answer}>
				<option value="">My Drive</option>
				{#each destinations as d (d.id)}<option value={d.id}>{d.path}</option>{/each}
			</select>
		{:else}
			<p>There's no undo in Cosmo for this. The rig keeps snapshots for 30 days.</p>
		{/if}
	</Dialog>
{/if}

{#if lectureBatch}
	<LectureBatchDialog folder={lectureBatch} path={pathOf(lectureBatch.id)} ondone={(m) => ((lectureBatch = null), toast(m, 'ok'))} onclose={() => (lectureBatch = null)} />
{/if}
{#if lecture}
	{@const f = lecture}
	<LectureDialog file={f} folder={pathOf(f.folder_id)} onqueued={(id) => makingNotes(id, f.name)} onclose={() => (lecture = null)} />
{/if}
<AccountDevicesModal open={!!accounts} initialTab={accounts || 'pair'} initialPairCode={pairCode} onClose={() => (accounts = '')} onSignedOut={signedIn} />
{#if versionsOf}
	<VersionsDialog id={versionsOf.id} name={versionsOf.name} ondone={(m) => (toast(m, 'ok'), void load(true))} onclose={() => (versionsOf = null)} />
{/if}
{#if sorting}
	<DuplicatesDialog
		{copies}
		{twins}
		where={(id) => pathOf(id) || 'My Drive'}
		ontrash={(id) => trash([id])}
		onkeep={(id) => each([id], () => ({ action: 'keep_copies', id }), 'Kept')}
		onclose={() => (sorting = false)}
	/>
{/if}
{#if keyDialog}
	<KeyModal
		folders={allFolders}
		target={keyDialog.target}
		preset={keyDialog.preset}
		presetGroup={PRESETS[keyDialog.preset].group}
		pickFolder={keyDialog.pickFolder}
		editing={keyDialog.editing}
		{keys}
		onClose={() => (keyDialog = null)}
		onChanged={() => {
			void loadKeys();
			void load(true);
		}}
		{toast}
	/>
{/if}
{#if converting}
	{@const c = converting}
	<ConvertModal
		file={c}
		siblingNames={files.filter((x) => x.folder_id === c.folder_id).map((x) => x.name)}
		onClose={() => (converting = null)}
		onSaved={async (name) => {
			toast(`Saved "${name}"`, 'ok');
			await load(true);
		}}
		onrig={jobs.online ? (format, options) => void convertOnRig(c, format, options) : undefined}
	/>
{/if}

<style>
	.app { height: 100dvh; display: flex; flex-direction: column; overflow: hidden; background: var(--mp-bg); color: var(--mp-text-body); font-family: var(--ui-font); }
	.app.gate { height: auto; min-height: 100dvh; overflow: visible; }
	button { font-family: var(--ui-font); }
	.bar-btn { padding: 0.45rem 0.8rem; border: 0; border-radius: 999px; background: var(--card); color: var(--ink); font: 600 0.76rem var(--ui-font); cursor: pointer; }
	.bar-btn:hover { background: var(--t2); }
	.menu-btn { display: none; }

	.work { flex: 1; min-height: 0; display: flex; border-top: 1px solid var(--mp-border); }
	aside { flex: 0 0 250px; min-width: 0; display: flex; flex-direction: column; min-height: 0; box-sizing: border-box; background: var(--mp-bg-elevated); border-right: 1px solid var(--mp-border); }
	.add { flex: none; display: grid; padding: 0.7rem 0.6rem 0.5rem; }
	.scroll { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 0.9rem; padding: 0 0.6rem 0.8rem; }
	aside ul { list-style: none; margin: 0; padding: 0; }
	.nav { display: flex; justify-content: space-between; width: 100%; padding: 0.42rem 0.6rem; border: 0; border-radius: 8px; background: none; color: var(--mp-text); font-size: 0.82rem; font-weight: 600; text-align: left; cursor: pointer; }
	.nav:hover, .nav.here { background: var(--mp-bg-subtle); }
	.nav span { font-weight: 400; color: var(--mp-text-muted); }
	.row { display: flex; flex-wrap: wrap; gap: 0.5rem; }

	.hit b { margin-right: 0.45em; font-weight: 600; color: var(--mp-text-body); }
	.hit { font-size: 0.72rem; color: var(--mp-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	mark { background: var(--t5); color: inherit; border-radius: 3px; }

	.note-tools { display: flex; gap: 0.5rem; padding: 0 0.8rem; }
	.note-tools a { flex: 1; }
	.note { font-size: 0.8rem; }

	.grid { list-style: none; margin: 0.4rem 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 0.8rem; }
	.grid li { position: relative; border-radius: var(--r-md); }
	.grid li.picked { outline: 2px solid var(--mp-accent); }
	.tile { display: grid; gap: 0.15rem; width: 100%; padding: 0.5rem; border: 1px solid var(--mp-border); border-radius: var(--r-md); background: var(--mp-bg-elevated); text-align: left; cursor: pointer; }
	.tile:hover { border-color: var(--mp-accent-secondary); }
	.thumb { position: relative; display: grid; place-items: center; aspect-ratio: 4 / 3; margin-bottom: 0.35rem; border-radius: 10px; background: var(--mp-bg-subtle); overflow: hidden; }
	.thumb img { width: 100%; height: 100%; object-fit: cover; }
	.thumb :global(.fi) { width: 34px; height: 34px; }
	.thumb .far { position: absolute; bottom: 0.45rem; display: flex; }
	.cap { font-size: 0.8rem; font-weight: 600; color: var(--mp-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding-right: 1.4rem; }
	.meta { font-size: 0.72rem; color: var(--mp-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-height: 1.2em; }
	.tile-more { position: absolute; right: 0.3rem; bottom: 1.35rem; width: 2rem; height: 2rem; border: 0; background: none; color: var(--mp-text-muted); font-size: 1rem; cursor: pointer; }

	.fab, .tabs, .shade { display: none; }
	.drop { position: fixed; inset: 0.8rem; z-index: 55; display: grid; place-items: center; border: 2px dashed var(--mp-accent); border-radius: var(--r-lg); background: color-mix(in srgb, var(--mp-bg) 88%, transparent); color: var(--mp-text); font-size: 1.1rem; font-weight: 600; pointer-events: none; }
	.toast { position: fixed; left: 50%; bottom: 4.5rem; z-index: 70; transform: translateX(-50%); width: max-content; max-width: min(34rem, calc(100vw - 2rem)); box-sizing: border-box; padding: 0.6rem 1rem; border-radius: var(--r-sm); background: var(--mp-btn-bg); color: var(--mp-btn-fg); font-size: 0.82rem; line-height: 1.4; }
	.toast.err { background: var(--mp-red); color: var(--mp-bg-elevated); }

	@media (max-width: 1180px) { .work:has(:global(.cv-pane)) aside { display: none; } }
	@media (max-width: 860px) {
		aside, .work:has(:global(.cv-pane)) aside { position: fixed; z-index: 50; inset: 0 auto 0 0; width: min(20rem, 86vw); display: none; padding-bottom: env(safe-area-inset-bottom); }
		aside.open, .work:has(:global(.cv-pane)) aside.open { display: flex; }
		.shade { display: block; position: fixed; z-index: 49; inset: 0; border: 0; background: rgba(20, 14, 26, 0.4); }
		.nav { padding: 0.7rem 0.6rem; font-size: 0.92rem; }
		.tabs { flex: none; display: grid; grid-template-columns: repeat(5, 1fr); border-top: 1px solid var(--mp-border); background: var(--mp-bg-elevated); padding-bottom: env(safe-area-inset-bottom); }
		.tabs button { padding: 0.85rem 0.2rem; border: 0; background: none; color: var(--mp-text-muted); font-size: 0.78rem; font-weight: 600; cursor: pointer; }
		.tabs .here { color: var(--mp-accent); }
		.fab { display: block; position: fixed; right: 1rem; bottom: calc(6.6rem + env(safe-area-inset-bottom)); z-index: 40; width: 3.4rem; height: 3.4rem; border: 0; border-radius: 50%; background: var(--mp-btn-bg); color: var(--mp-btn-fg); font-size: 1.7rem; line-height: 1; cursor: pointer; box-shadow: 0 8px 22px rgba(20, 14, 26, 0.28); }
		.toast { bottom: 7.5rem; }
	}
</style>
