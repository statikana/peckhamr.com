<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { replaceState } from '$app/navigation';
	import { loadKatex, type Katex } from '../../lib/bloom/katex';
	import SiteBar from '../../lib/bloom/SiteBar.svelte';
	import { CosmoDoc } from '../../lib/tex/cosmoDoc.svelte';
	import { STARTER, escapeHtml, firstErrorLine, texToPreviewHtml } from '../../lib/tex/preview';
	import { Handwriting, type Photo } from '../../lib/tex/handwriting.svelte';
	import PhotoPanel from '../../lib/tex/PhotoPanel.svelte';
	import { scrollTo, typeIn } from '../../lib/tex/textarea';
	import { choosePhotos, photosIn } from '../../lib/photo';

	type Engine = 'pdflatex' | 'xelatex' | 'lualatex';
	type Tab = 'edit' | 'preview' | 'pdf' | 'log';

	const DRAFT_KEY = 'tex-draft:v1';
	const API = '/studio/api';

	let source = $state('');
	let fileName = $state('main.tex');
	let engine = $state<Engine>('pdflatex');
	let saveToDrive = $state(false);
	/** A .zip opened from disk compiles as a whole project; the editor isn't used for it. */
	let zipFile = $state<File | null>(null);
	let zipMain = $state('');
	/** The document lives in Cosmo (?file=): it saves itself there, and its PDF goes next to it. */
	let doc = $state.raw<CosmoDoc | null>(null);

	let katex = $state.raw<Katex | null>(null);
	let isOwner = $state(false);
	let ownerChecked = $state(false);
	let runnerOnline = $state<boolean | null>(null);

	let tab = $state<Tab>('preview');
	let isPhone = $state(false);
	let compiling = $state(false);
	let compileStatus = $state('');
	let compileError = $state('');
	let errorAt = $state<{ line: number; message: string } | null>(null);
	let log = $state('');
	let pdfUrl = $state('');
	let pdfName = $state('');
	let savedFileId = $state('');
	let lastCompiled = $state(0);

	let editor = $state<HTMLTextAreaElement | undefined>();
	let fileInput = $state<HTMLInputElement | undefined>();
	let caret = $state({ line: 1, col: 1 });

	// ---- Preview (debounced) ----
	let previewHtml = $state('');
	let previewTimer: ReturnType<typeof setTimeout> | undefined;
	let preview = $state<HTMLElement | undefined>();
	/** A place in the source to bring into view, once it's drawn. */
	let lookAt = $state(-1);

	function renderMath(tex: string, display: boolean): string {
		if (!katex) return `<code>${escapeHtml(tex)}</code>`;
		try {
			return katex.renderToString(tex, { displayMode: display, throwOnError: false, errorColor: 'var(--mp-red)', output: 'html', strict: 'ignore', trust: false });
		} catch {
			return `<code class="tp-bad">${escapeHtml(tex)}</code>`;
		}
	}

	$effect(() => {
		const src = source;
		const spot = lookAt;
		void katex; // again once it's there
		clearTimeout(previewTimer);
		previewTimer = setTimeout(async () => {
			try {
				previewHtml = texToPreviewHtml(src, renderMath, spot).html;
			} catch (e) {
				previewHtml = `<p class="tp-bad">Preview error: ${escapeHtml(String(e))}</p>`;
			}
			if (spot < 0) return;
			await tick();
			preview?.querySelector('.tp-spot')?.scrollIntoView({ block: 'start' });
			lookAt = -1;
		}, 120);
	});

	// ---- Handwriting: a photo of a page, as LaTeX at the cursor ----
	const hand = new Handwriting({
		text: () => source,
		cursor: () => editor?.selectionStart ?? source.length,
		put: (from, to, text) => editor && typeIn(editor, from, to, text),
		file: () => doc?.id,
		arrived: (at) => {
			lookAt = at;
			updateCaret();
		}
	});
	$effect(() => {
		void source;
		untrack(() => hand.edited());
	});
	const takesPhotos = $derived(isOwner && !zipFile);

	function compare(p: Photo) {
		tab = 'preview';
		if (p.isIn) lookAt = p.span.from;
	}
	function onPaste(e: ClipboardEvent) {
		// What's copied from a spreadsheet or a word processor is a picture too.
		if (!takesPhotos || e.clipboardData?.getData('text/plain')) return;
		const photos = photosIn(e.clipboardData);
		if (photos.length) e.preventDefault();
		hand.take(photos);
	}
	const hasPhotos = (e: DragEvent) => takesPhotos && [...(e.dataTransfer?.items ?? [])].some((i) => i.kind === 'file' && i.type.startsWith('image/'));
	function onDrop(e: DragEvent) {
		if (!hasPhotos(e)) return;
		e.preventDefault();
		hand.take(photosIn(e.dataTransfer));
	}

	// ---- Draft autosave (this browser only) ----
	let draftTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		const draft = { source, fileName, engine };
		clearTimeout(draftTimer);
		if (doc) return void doc.edited(source);
		draftTimer = setTimeout(() => {
			try {
				localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
			} catch {
				// private mode: no autosave
			}
		}, 400);
	});

	async function checkOwner() {
		try {
			const res = await fetch('/api/auth?action=me', { cache: 'no-store' });
			const d = (await res.json()) as { isOwner?: boolean };
			isOwner = !!d.isOwner;
			if (isOwner) {
				const info = (await fetch(API, { cache: 'no-store' }).then((r) => r.json())) as { runner_online?: boolean };
				runnerOnline = !!info?.runner_online;
			}
		} catch {
			isOwner = false;
		} finally {
			ownerChecked = true;
		}
	}

	async function openFromCosmo(id: string) {
		try {
			const opened = await CosmoDoc.open(id);
			hand.leave();
			zipFile = null;
			source = opened.text;
			fileName = opened.doc.name;
			doc = opened.doc;
		} catch (err) {
			compileError = (err as Error).message;
			leaveCosmo();
		}
	}
	/** Back to a document of this browser's own. */
	function leaveCosmo() {
		if (doc) void doc.save(source);
		doc = null;
		if (new URLSearchParams(location.search).has('file')) replaceState('/tex/', {});
	}

	onMount(() => {
		const wanted = new URLSearchParams(location.search).get('file');
		if (wanted) void openFromCosmo(wanted);
		// Leaving the page doesn't wait for the pause in typing.
		const leaving = () => document.visibilityState === 'hidden' && void doc?.save(source, { keepalive: source.length < 60_000 });
		document.addEventListener('visibilitychange', leaving);
		try {
			const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
			if (d && typeof d.source === 'string') {
				source = d.source;
				fileName = typeof d.fileName === 'string' && d.fileName ? d.fileName : 'main.tex';
				if (['pdflatex', 'xelatex', 'lualatex'].includes(d.engine)) engine = d.engine;
			}
		} catch {
			// ignore
		}
		if (!source) source = STARTER;
		void loadKatex().then((k) => (katex = k), () => {});
		void checkOwner();
		const mq = window.matchMedia('(max-width: 820px)');
		const sync = () => {
			isPhone = mq.matches;
			if (isPhone && tab === 'log' && !log) tab = 'edit';
		};
		sync();
		if (isPhone) tab = 'edit';
		mq.addEventListener('change', sync);
		return () => {
			document.removeEventListener('visibilitychange', leaving);
			mq.removeEventListener('change', sync);
			for (const p of [...hand.photos]) hand.close(p);
			if (pdfUrl) URL.revokeObjectURL(pdfUrl);
		};
	});

	// ---- Editor helpers ----
	function updateCaret() {
		if (!editor) return;
		const before = source.slice(0, editor.selectionStart);
		const lines = before.split('\n');
		caret = { line: lines.length, col: lines[lines.length - 1].length + 1 };
	}

	function onEditorKey(e: KeyboardEvent) {
		if (e.key === 'Tab' && !e.shiftKey && editor) {
			e.preventDefault();
			const { selectionStart: a, selectionEnd: b } = editor;
			typeIn(editor, a, b, '  ');
			editor.setSelectionRange(a + 2, a + 2);
		}
	}

	function onGlobalKey(e: KeyboardEvent) {
		if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key.toLowerCase() === 's')) {
			e.preventDefault();
			void compile();
		}
	}

	async function goToLine(line: number) {
		if (isPhone) tab = 'edit';
		await tick();
		if (!editor) return;
		const lines = source.split('\n');
		const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
		const end = start + (lines[line - 1]?.length ?? 0);
		editor.focus();
		editor.setSelectionRange(start, end);
		scrollTo(editor, start);
		updateCaret();
	}

	// ---- Files ----
	async function openFile(list: FileList | null) {
		const f = list?.[0];
		if (fileInput) fileInput.value = '';
		if (!f) return;
		if (/\.zip$/i.test(f.name)) {
			leaveCosmo();
			zipFile = f;
			zipMain = '';
			fileName = f.name;
			compileError = '';
			return;
		}
		if (!/\.tex$/i.test(f.name)) {
			compileError = 'Open a .tex file or a .zip project';
			return;
		}
		leaveCosmo();
		hand.leave();
		zipFile = null;
		source = await f.text();
		fileName = f.name;
		if (isPhone) tab = 'edit';
	}

	function downloadTex() {
		const blob = new Blob([source], { type: 'application/x-tex' });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = /\.tex$/i.test(fileName) ? fileName : `${fileName}.tex`;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 1000);
	}

	function newDocument() {
		leaveCosmo();
		hand.leave();
		zipFile = null;
		source = STARTER;
		fileName = 'main.tex';
	}

	// ---- Compile on the rig ----
	async function compile() {
		if (compiling || !isOwner) return;
		compiling = true;
		compileError = '';
		errorAt = null;
		savedFileId = '';
		compileStatus = 'Sending…';
		const started = Date.now();
		try {
			if (doc) {
				await doc.save(source);
				if (doc.state !== 'saved') throw new Error(doc.state === 'changed' ? 'First say which version to keep' : `Couldn’t save it to Cosmo: ${doc.error}`);
			}
			const name = zipFile ? zipFile.name : /\.tex$/i.test(fileName) ? fileName : `${fileName}.tex`;
			const q = new URLSearchParams({ op: 'tex', engine, ...(doc ? { file: doc.id, save: '1', folder_id: doc.folder } : { name }) });
			if (zipFile && zipMain.trim()) q.set('main', zipMain.trim());
			if (saveToDrive && !doc) q.set('save', '1');
			const body = doc ? 'cosmo' : (zipFile ?? new Blob([source], { type: 'application/x-tex' }));
			const res = await fetch(`${API}?${q}`, {
				method: 'POST',
				headers: { 'Content-Type': doc ? 'application/octet-stream' : zipFile ? 'application/zip' : 'application/x-tex' },
				body
			});
			const queued = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; status_url?: string; rig_online?: boolean };
			if (!res.ok || !queued.ok || !queued.status_url) throw new Error(queued.error || `HTTP ${res.status}`);
			runnerOnline = !!queued.rig_online;
			compileStatus = queued.rig_online ? 'Compiling on the rig…' : 'Queued; the rig runner is offline, it will compile when it comes back…';

			for (;;) {
				await new Promise((r) => setTimeout(r, 1200));
				const st = (await fetch(queued.status_url, { cache: 'no-store' }).then((r) => r.json())) as { job?: Record<string, any>; error?: string; rig_online?: boolean };
				const job = st?.job;
				if (!job) throw new Error(st?.error || 'Lost the job');
				if (job.status === 'converted') {
					log = job.log || '';
					const pdf = await fetch(job.download_url);
					if (!pdf.ok) throw new Error('Couldn’t download the PDF');
					if (pdfUrl) URL.revokeObjectURL(pdfUrl);
					pdfUrl = URL.createObjectURL(await pdf.blob());
					pdfName = job.output_name || 'document.pdf';
					savedFileId = job.saved_file_id || '';
					lastCompiled = Date.now();
					compileStatus = `Built in ${((Date.now() - started) / 1000).toFixed(1)}s${savedFileId ? (doc ? ', saved next to it in Cosmo' : ', saved to Drive') : ''}${job.save_error ? ` (not saved: ${job.save_error})` : ''}`;
					tab = 'pdf';
					break;
				}
				if (job.status === 'error') {
					log = job.log || '';
					compileError = job.error || 'The build failed';
					errorAt = firstErrorLine(log) ?? firstErrorLine(compileError);
					compileStatus = '';
					tab = 'log';
					break;
				}
				const secs = Math.round((Date.now() - started) / 1000);
				if (secs > 300) throw new Error('Still waiting after 5 minutes; check the rig runner');
				compileStatus = `${job.status === 'running' ? 'Compiling on the rig' : st.rig_online ? 'Waiting for the rig' : 'Queued; the rig runner is offline'}… ${secs}s`;
			}
		} catch (e) {
			compileError = e instanceof Error ? e.message : String(e);
			compileStatus = '';
		} finally {
			compiling = false;
		}
	}

	const lineCount = $derived(source.split('\n').length);
</script>

<svelte:window onkeydown={onGlobalKey} />

<svelte:head>
	<title>TeX · peckhamr.com</title>
</svelte:head>

<div class="tex-app">
	<SiteBar title="TeX" accent="editor" flush>
		{#if ownerChecked && isOwner}
			<span class="rig" class:on={runnerOnline} title={runnerOnline ? 'The rig runner is online' : 'The rig runner is offline; builds wait for it'}>
				<span class="dot"></span>{runnerOnline ? 'Rig online' : 'Rig offline'}
			</span>
		{/if}
	</SiteBar>

	<div class="toolbar">
		<div class="tb-left">
			{#if doc}<a class="name where" href={doc.href} title="Open its folder in Cosmo">{doc.name}</a>{:else}<input class="name" bind:value={fileName} aria-label="File name" spellcheck="false" />{/if}
			<button type="button" class="btn" onclick={() => fileInput?.click()}>Open</button>
			<button type="button" class="btn" onclick={downloadTex} disabled={!!zipFile}>Download .tex</button>
			<button type="button" class="btn ghost" onclick={newDocument}>New</button>
			{#if isOwner}<button type="button" class="btn" disabled={!takesPhotos} onclick={async () => hand.take(await choosePhotos({ many: true }))} title="Handwriting or a printed page, as LaTeX at the cursor">From a photo</button>{/if}
			<input bind:this={fileInput} type="file" accept=".tex,.zip" hidden onchange={(e) => openFile((e.currentTarget as HTMLInputElement).files)} />
		</div>
		<div class="tb-right">
			<select bind:value={engine} aria-label="TeX engine">
				<option value="pdflatex">pdfLaTeX</option>
				<option value="xelatex">XeLaTeX</option>
				<option value="lualatex">LuaLaTeX</option>
			</select>
			{#if isOwner && !doc}
				<label class="chk"><input type="checkbox" bind:checked={saveToDrive} /> Save PDF to Drive</label>
			{/if}
			<button type="button" class="btn primary" onclick={compile} disabled={compiling || !isOwner} title={isOwner ? 'Ctrl+Enter' : 'Sign in to build PDFs'}>
				{compiling ? 'Building…' : 'Build PDF'}
			</button>
		</div>
	</div>

	{#if zipFile}
		<div class="banner">
			<span>Building the project <strong>{zipFile.name}</strong> as is.</span>
			<label>File to compile <input bind:value={zipMain} placeholder="auto (main.tex)" spellcheck="false" /></label>
			<button type="button" class="btn ghost" onclick={() => (zipFile = null)}>Back to the editor</button>
		</div>
	{/if}
	{#if doc?.state === 'changed'}
		<div class="banner">
			<span>This file changed in Cosmo since you opened it. Nothing here is saved until you pick one.</span>
			<button type="button" class="btn" onclick={async () => (source = await doc!.reload())}>Load that one</button>
			<button type="button" class="btn" onclick={() => doc!.save(source, { force: true })}>Keep mine</button>
		</div>
	{/if}
	{#if ownerChecked && !isOwner}
		<div class="banner muted">The preview works for everyone. Building real PDFs on the rig needs signing in.</div>
	{/if}
	{#if compileStatus || compileError}
		<div class="status" class:err={!!compileError}>
			{#if compileError}
				<span>{compileError}</span>
				{#if errorAt}<button type="button" class="link" onclick={() => goToLine(errorAt!.line)}>Go to line {errorAt.line}</button>{/if}
			{:else}
				<span>{compileStatus}</span>
			{/if}
		</div>
	{/if}

	{#if isPhone}
		<div class="tabs" role="tablist">
			{#each [['edit', 'Edit'], ['preview', 'Preview'], ['pdf', 'PDF'], ['log', 'Log']] as [id, label]}
				<button type="button" role="tab" aria-selected={tab === id} class:on={tab === id} onclick={() => (tab = id as Tab)}>{label}</button>
			{/each}
		</div>
	{/if}

	<div class="panes" class:phone={isPhone} class:wide-view={tab === 'pdf' && !isPhone} class:with-photo={hand.shown}>
		<section class="pane editor-pane" class:hidden={isPhone && tab !== 'edit'}>
			<textarea
				bind:this={editor}
				bind:value={source}
				class="editor"
				spellcheck="false"
				autocapitalize="off"
				autocomplete="off"
				aria-label="LaTeX source"
				disabled={!!zipFile}
				onkeydown={onEditorKey}
				onkeyup={updateCaret}
				onclick={updateCaret}
				onpaste={onPaste}
				ondragover={(e) => hasPhotos(e) && e.preventDefault()}
				ondrop={onDrop}
			></textarea>
			<div class="editor-foot">Line {caret.line}, column {caret.col} · {lineCount} lines · {!doc ? 'draft saved in this browser' : doc.state === 'saved' ? 'saved in Cosmo' : doc.state === 'saving' ? 'saving...' : doc.state === 'changed' ? 'not saved' : `not saved: ${doc.error}`}</div>
		</section>

		{#if hand.shown}
			<div class="photo" class:small={isPhone && tab !== 'preview'}>
				<PhotoPanel {hand} {source} small={isPhone && tab !== 'preview'} oncompare={compare} ongo={goToLine} />
			</div>
		{/if}

		<section class="pane view-pane" class:hidden={isPhone && tab === 'edit'}>
			{#if !isPhone}
				<div class="tabs" role="tablist">
					{#each [['preview', 'Preview'], ['pdf', 'PDF'], ['log', 'Log']] as [id, label]}
						<button type="button" role="tab" aria-selected={tab === id} class:on={tab === id} onclick={() => (tab = id as Tab)}>
							{label}{#if id === 'log' && compileError}<span class="badge">!</span>{/if}
						</button>
					{/each}
				</div>
			{/if}
			{#if tab === 'preview' || (tab === 'edit' && !isPhone)}
				<article class="preview" bind:this={preview}>
					{@html previewHtml}
				</article>
				<p class="hint">Quick preview: math, sections, lists and text. Packages, layout and references only show up in the PDF.</p>
			{:else if tab === 'pdf'}
				{#if pdfUrl}
					<div class="pdf-bar">
						<span>{pdfName} · built {new Date(lastCompiled).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
						<a class="btn" href={pdfUrl} download={pdfName}>Download</a>
						<a class="btn ghost" href={pdfUrl} target="_blank" rel="noopener">Open</a>
					</div>
					<!-- No thumbnail sidebar, page fit to the pane width (Chrome/Firefox PDF viewers read these). -->
					<iframe class="pdf" src={`${pdfUrl}#navpanes=0&view=FitH`} title="Built PDF"></iframe>
				{:else}
					<div class="empty">No PDF yet. {isOwner ? 'Press Build PDF (Ctrl+Enter).' : 'Sign in to build one.'}</div>
				{/if}
			{:else if tab === 'log'}
				{#if log}
					<pre class="log">{log}</pre>
				{:else}
					<div class="empty">The compiler log shows up here after a build.</div>
				{/if}
			{/if}
		</section>
	</div>
</div>

<style>
	.tex-app {
		min-height: 100vh;
		display: flex;
		flex-direction: column;
		color: var(--mp-text);
	}
	.toolbar {
		display: flex;
		justify-content: space-between;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.5rem;
		padding: 0.5rem 1rem;
	}
	.tb-left,
	.tb-right {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	.name,
	select,
	.banner input {
		padding: 0.4rem 0.55rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font: 500 0.82rem var(--ui-font);
		min-width: 0;
	}
	.name {
		width: 12rem;
		font-family: var(--mono-font);
	}
	.where {
		overflow: hidden;
		text-overflow: ellipsis;
		text-decoration: none;
		white-space: nowrap;
	}
	.btn {
		padding: 0.4rem 0.75rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-elevated, var(--mp-bg));
		color: var(--mp-text);
		font: 500 0.8rem var(--ui-font);
		text-decoration: none;
		cursor: pointer;
		white-space: nowrap;
	}
	.btn:hover:not(:disabled) {
		border-color: var(--mp-accent);
	}
	.btn.primary {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		border-color: var(--mp-btn-bg);
		font-weight: 600;
	}
	.btn.ghost {
		background: transparent;
	}
	.btn:disabled {
		opacity: 0.55;
		cursor: default;
	}
	.chk {
		display: flex;
		align-items: center;
		gap: 0.3rem;
		font: 400 0.8rem var(--ui-font);
		color: var(--mp-text-muted);
	}
	.rig {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		font: 500 0.76rem var(--ui-font);
		color: var(--mp-text-muted);
	}
	.rig .dot {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
		background: var(--mp-text-faint, #999);
	}
	.rig.on .dot {
		background: var(--mp-green, #2a8a4a);
	}
	.banner,
	.status {
		margin: 0 1rem 0.5rem;
		padding: 0.5rem 0.7rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border);
		background: var(--mp-bg-elevated, var(--mp-bg));
		font: 400 0.82rem var(--ui-font);
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.6rem;
	}
	.banner label {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		color: var(--mp-text-muted);
	}
	.banner.muted {
		color: var(--mp-text-muted);
	}
	.status.err {
		border-color: var(--mp-red);
		color: var(--mp-red);
	}
	.link {
		border: none;
		background: none;
		padding: 0;
		color: inherit;
		text-decoration: underline;
		cursor: pointer;
		font: inherit;
	}
	.panes {
		flex: 1;
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 0.75rem;
		padding: 0 1rem 1rem;
		transition: grid-template-columns 0.2s ease;
	}
	/* The PDF gets more room than the source while it's being read. */
	.panes.wide-view {
		grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
	}
	.photo {
		display: grid;
		min-width: 0;
		min-height: 0;
	}
	/* The panes fill the window and scroll by themselves, so the source, a photo and the preview can be
	   next to each other wherever they are. */
	@media (min-width: 821px) {
		.tex-app {
			height: 100dvh;
			min-height: 34rem;
		}
		.panes {
			min-height: 0;
		}
		.panes.with-photo {
			grid-template-rows: minmax(0, 11fr) minmax(0, 9fr);
		}
		.with-photo .editor-pane {
			grid-row: 1 / 3;
		}
	}
	@media (min-width: 1100px) {
		.panes.with-photo {
			grid-template-columns: repeat(3, minmax(0, 1fr));
			grid-template-rows: minmax(0, 1fr);
		}
		.with-photo .editor-pane {
			grid-row: auto;
		}
	}
	.panes.phone {
		grid-template-columns: minmax(0, 1fr);
	}
	/* On a phone it stays in view above the preview, which scrolls under it. */
	.phone .photo {
		order: -1;
	}
	.phone .photo:not(.small) {
		position: sticky;
		top: env(safe-area-inset-top, 0px);
		z-index: 2;
		height: 48dvh;
		border-radius: 18px;
		box-shadow: 0 0 0 0.5rem var(--mp-bg);
	}
	.preview :global(.tp-spot) {
		scroll-margin-top: 1rem;
	}
	.phone .preview :global(.tp-spot) {
		scroll-margin-top: calc(50dvh + env(safe-area-inset-top, 0px));
	}
	.pane {
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
		background: var(--card);
		border-radius: 18px;
		overflow: hidden;
	}
	.pane.hidden {
		display: none;
	}
	.editor {
		flex: 1;
		width: 100%;
		min-height: 0;
		box-sizing: border-box;
		resize: none;
		border: none;
		outline: none;
		padding: 0.9rem 1rem;
		background: transparent;
		color: var(--mp-text);
		font: 0.84rem/1.55 var(--mono-font);
		tab-size: 2;
	}
	.editor:disabled {
		opacity: 0.5;
	}
	.editor-foot,
	.hint {
		padding: 0.35rem 1rem;
		border-top: 1px solid var(--mp-border);
		font: 400 0.72rem var(--ui-font);
		color: var(--mp-text-muted);
		margin: 0;
	}
	.tabs {
		display: flex;
		gap: 0.25rem;
		padding: 0.4rem;
		border-bottom: 1px solid var(--mp-border);
	}
	.tex-app > .tabs {
		margin: 0 1rem 0.5rem;
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		background: var(--mp-bg-elevated, var(--mp-bg));
	}
	.tabs button {
		flex: 0 0 auto;
		padding: 0.35rem 0.75rem;
		border: none;
		border-radius: 8px;
		background: transparent;
		color: var(--mp-text-muted);
		font: 600 0.78rem var(--ui-font);
		cursor: pointer;
	}
	.tex-app > .tabs button {
		flex: 1;
	}
	.tabs button.on {
		background: var(--mp-bg);
		color: var(--mp-text);
	}
	.badge {
		margin-left: 0.3rem;
		color: var(--mp-red);
	}
	.preview {
		flex: 1;
		overflow: auto;
		padding: 1.2rem 1.4rem;
		font: 400 0.95rem/1.6 var(--serif, Georgia, serif);
	}
	.preview :global(h1) {
		font-size: 1.6rem;
		margin: 0 0 0.2rem;
		text-align: center;
	}
	.preview :global(.tp-title) {
		text-align: center;
		margin-bottom: 1.2rem;
	}
	.preview :global(.tp-author),
	.preview :global(.tp-date) {
		margin: 0.1rem 0;
		color: var(--mp-text-muted);
	}
	.preview :global(h2) {
		font-size: 1.2rem;
		margin: 1.1rem 0 0.4rem;
	}
	.preview :global(h3) {
		font-size: 1.05rem;
		margin: 0.9rem 0 0.3rem;
	}
	.preview :global(p) {
		margin: 0.45rem 0;
	}
	.preview :global(.tp-display) {
		margin: 0.7rem 0;
		overflow-x: auto;
		text-align: center;
	}
	.preview :global(.tp-table) {
		border-collapse: collapse;
		margin: 0.6rem auto;
	}
	.preview :global(.tp-table td) {
		padding: 0.1rem 0.45rem;
		vertical-align: top;
	}
	.preview :global(.tp-l) {
		text-align: left;
	}
	.preview :global(.tp-c) {
		text-align: center;
	}
	.preview :global(.tp-r) {
		text-align: right;
	}
	.preview :global(td.tp-bl) {
		border-left: 1px solid var(--mp-text-muted);
	}
	.preview :global(td.tp-br) {
		border-right: 1px solid var(--mp-text-muted);
	}
	.preview :global(tr.tp-hl > td) {
		border-top: 1px solid var(--mp-text-muted);
	}
	.preview :global(tr.tp-hlb > td) {
		border-bottom: 1px solid var(--mp-text-muted);
	}
	.preview :global(.tp-figure) {
		margin: 0.8rem 0;
		text-align: center;
	}
	.preview :global(.tp-figbox) {
		display: inline-block;
		padding: 1.2rem 1.6rem;
		border: 1px dashed var(--mp-border-strong);
		border-radius: 8px;
		font: 0.75rem var(--mono-font);
		color: var(--mp-text-muted);
	}
	.preview :global(figcaption) {
		font-size: 0.85rem;
		color: var(--mp-text-muted);
		margin-top: 0.3rem;
	}
	.preview :global(.tp-footnote) {
		font-size: 0.8em;
		color: var(--mp-text-muted);
	}
	.preview :global(.tp-verbatim),
	.log {
		font: 0.78rem/1.45 var(--mono-font);
		white-space: pre-wrap;
		word-break: break-word;
	}
	.preview :global(.tp-sc) {
		font-variant: small-caps;
	}
	.preview :global(.tp-bad) {
		color: var(--mp-red);
	}
	.preview :global(.tp-abstract) {
		margin: 0.6rem 1.5rem;
		font-size: 0.9rem;
	}
	.preview :global(.tp-cols) {
		column-gap: 1.4rem;
		column-rule: 1px solid var(--mp-border);
	}
	.preview :global(.tp-cols > :first-child) {
		margin-top: 0;
	}
	.preview :global(.tp-colbreak) {
		break-after: column;
	}
	.preview :global(.tp-colorbox) {
		display: inline-block;
		padding: 0 0.25em;
	}
	.preview :global(.tp-colorbox:has(> .tp-full)) {
		display: block;
		padding: 0.05em 0.35em;
	}
	.preview :global(.tp-parbox) {
		display: inline-block;
	}
	.preview :global(.tp-parbox.tp-full) {
		display: block;
	}
	.preview :global(.tp-minipage),
	.preview :global(.tp-sub) {
		display: inline-block;
		vertical-align: top;
		box-sizing: border-box;
		padding: 0 0.4rem;
	}
	.preview :global(.tp-center) {
		text-align: center;
	}
	.preview :global(.tp-right) {
		text-align: right;
	}
	.preview :global(.tp-left) {
		text-align: left;
	}
	.preview :global(.tp-thm),
	.preview :global(.tp-proof) {
		margin: 0.6rem 0;
	}
	.preview :global(.tp-thm) {
		font-style: italic;
	}
	.preview :global(.tp-thm strong) {
		font-style: normal;
	}
	.preview :global(.tp-qed) {
		float: right;
	}
	.preview :global(.tp-box) {
		margin: 0.7rem 0;
		padding: 0.5rem 0.8rem;
		border: 1px solid var(--mp-border-strong);
		border-radius: 8px;
	}
	.preview :global(.tp-box-title) {
		font-weight: 700;
		margin-bottom: 0.3rem;
	}
	.preview :global(.tp-fbox) {
		border: 1px solid currentColor;
		padding: 0 0.2em;
	}
	.preview :global(.tp-rule) {
		display: block;
		border-top: 1px solid currentColor;
		margin: 0.4rem 0;
	}
	.preview :global(.tp-tt) {
		font-family: var(--mono-font);
		font-size: 0.9em;
	}
	.preview :global(.tp-sf) {
		font-family: var(--ui-font);
	}
	.preview :global(.tp-upper) {
		text-transform: uppercase;
	}
	.preview :global(.tp-lower) {
		text-transform: lowercase;
	}
	.preview :global(.tp-custom) {
		list-style: none;
	}
	.preview :global(.tp-label) {
		margin-left: -1.1em;
		font-weight: 600;
	}
	.preview :global(ul),
	.preview :global(ol) {
		padding-left: 1.3em;
		margin: 0.3rem 0;
	}
	.preview :global(.tp-pic) {
		display: block;
		margin: 0.6rem auto;
		text-align: center;
	}
	.pdf-bar {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
		padding: 0.4rem 0.6rem;
		border-bottom: 1px solid var(--mp-border);
		font: 400 0.78rem var(--ui-font);
		color: var(--mp-text-muted);
	}
	.pdf-bar span {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.pdf {
		flex: 1;
		width: 100%;
		min-height: 0;
		border: none;
		background: #fff;
	}
	.log {
		flex: 1;
		margin: 0;
		padding: 0.9rem 1rem;
		overflow: auto;
	}
	.empty {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 2rem;
		text-align: center;
		font: 400 0.86rem var(--ui-font);
		color: var(--mp-text-muted);
	}
	/* 44 px to touch, and iOS zooms in on what's smaller than 16 px. */
	@media (pointer: coarse) {
		.btn,
		.name,
		select,
		.tabs button,
		.banner input {
			box-sizing: border-box;
			min-height: 44px;
		}
		a.btn,
		.where {
			display: inline-flex;
			align-items: center;
		}
		.editor,
		.name,
		select,
		.banner input {
			font-size: 16px;
		}
	}
	@media (max-width: 820px) {
		.toolbar {
			padding: 0.5rem 0.75rem;
		}
		.name {
			width: 100%;
			flex: 1 1 100%;
		}
		.panes {
			padding: 0 0.75rem 0.75rem;
		}
		.pane {
			min-height: 70vh;
		}
		.banner,
		.status,
		.tex-app > .tabs {
			margin-left: 0.75rem;
			margin-right: 0.75rem;
		}
	}
</style>
