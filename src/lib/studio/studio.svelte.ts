/** Studio's state: what's loaded, the settings, what's running and what came out. One per page. */
import { adjustPhoto } from './adjustPhoto';
import { convertAudio, convertPhoto, convertVideo, isPdf, mergeToPdf, stem, type Kind, type Made, type PhotoJob } from './convertHere';
import { extOf, mediaKindOf } from './convertFile';
import { defaultOutputFormat } from './defaultFormat';
import { flattensAlpha, toBlob } from './encodeImage';
import { drawPage, openPdf } from './pdfjs';
import { cancelOnRig, convertOnRig } from './rigConvert';
import { AUDIO_EDITS, AUDIO_OUTPUT, PDF_DEFAULTS, PHOTO_EDITS, PHOTO_OUTPUT, VIDEO_EDITS, VIDEO_OUTPUT, rigAudio, rigPhoto, rigVideo } from './settings';

const ENGINE_KEY = 'peckhamr-studio-engine';
export const kindOf = (f: File): Kind => {
	// A GIF opens as a picture here, though mediaKindOf counts it as a video.
	const kind = /\.gif$/i.test(f.name) || isPdf(f) ? null : mediaKindOf(f.type, f.name);
	return kind === 'video' || kind === 'audio' ? kind : 'photo';
};
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function bytes(n: number): string {
	if (!(n > 0)) return '0 B';
	if (n < 1024) return `${n} B`;
	return n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 ** 2).toFixed(2)} MB`;
}
export function clock(sec: number): string {
	if (!sec || !Number.isFinite(sec)) return '0:00';
	return `${Math.floor(sec / 60)}:${(sec % 60).toFixed(1).padStart(4, '0')}`;
}

export class Studio {
	photo = $state({ ...PHOTO_OUTPUT, ...PHOTO_EDITS });
	pdf = $state({ ...PDF_DEFAULTS });
	video = $state({ ...VIDEO_OUTPUT, ...VIDEO_EDITS });
	audio = $state({ ...AUDIO_OUTPUT, ...AUDIO_EDITS });

	tab = $state<Kind>('photo');
	files = $state.raw<File[]>([]);
	at = $state(0);
	file = $derived<File | null>(this.files[this.at] ?? null);
	isPdf = $derived(!!this.file && isPdf(this.file));
	/** An address of the file, or of the PDF page, for the preview. */
	preview = $state('');
	/** The file as it is, whatever the settings: pixels, seconds, and where it's playing. */
	media = $state({ w: 0, h: 0, duration: 0, time: 0 });
	pages = $state({ count: 0, at: 1, loading: false });
	/** The crop box is being drawn. */
	cropping = $state(false);
	/** What "Apply" replaced, for undoing. */
	before = $state.raw<File[]>([]);

	message = $state('');
	busy = $state(false);
	progress = $state({ pct: 0, what: '' });
	rigJob = $state('');
	made = $state.raw<Made[]>([]);
	/** The latest text read or heard. */
	words = $state.raw<{ text: string; srt: string; vtt: string }>({ text: '', srt: '', vtt: '' });

	// ---------------------------------------------------------------- the rig
	owner = $state(false);
	#ownerKnown = $state(false);
	#rigOnline = $state(false);
	checking = $state(false);
	#engine = $state<'local' | 'gpu'>('local');
	/** The rig works for the owner only. A choice of "rig" made here earlier doesn't count for anyone else. */
	rig = $derived(this.owner && this.#rigOnline);
	engine = $derived(this.#ownerKnown && !this.owner ? 'local' : this.#engine);
	onRig = $derived(this.engine === 'gpu' && this.rig);

	async start() {
		try {
			if (localStorage.getItem(ENGINE_KEY) === 'gpu') this.#engine = 'gpu';
		} catch {
			// private window
		}
		const me = await fetch('/api/auth?action=me', { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
		this.owner = !!me?.isOwner;
		this.#ownerKnown = true;
	}
	setEngine(to: 'local' | 'gpu') {
		this.#engine = to;
		try {
			localStorage.setItem(ENGINE_KEY, to);
		} catch {
			// private window
		}
	}
	async checkRig() {
		this.checking = true;
		const d = await fetch('/cosmo/api?action=device_status', { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
		this.#rigOnline = !!d?.rig?.online;
		this.checking = false;
	}

	// ---------------------------------------------------------------- files in
	/** Where in Cosmo the first file came from, if it did: results go back next to it. */
	cosmo = $state.raw<{ id: string; folder: string; file: File } | null>(null);

	load(list: Iterable<File> | null | undefined) {
		const files = [...(list ?? [])];
		if (!files.length) return;
		this.cosmo = null;
		this.before = [];
		this.files = files;
		this.photo.cropRect = null;
		this.cropping = false;
		this.pick(0);
		// Results start out in the file's own format. Only on loading, so a format chosen for
		// several files stays while clicking between them.
		this[this.tab].format = this.#ownFormat(this.tab);
	}
	#ownFormat(kind: Kind) {
		const f = this.file;
		return f && kindOf(f) === kind ? defaultOutputFormat(f.name, f.type, kind) : { photo: 'jpg', video: 'mp4', audio: 'mp3' }[kind];
	}

	pick(index: number) {
		this.at = index;
		const f = this.files[index];
		if (!f) return;
		URL.revokeObjectURL(this.preview);
		this.preview = '';
		this.tab = kindOf(f);
		this.media = { w: 0, h: 0, duration: 0, time: 0 };
		this.pages = { count: 0, at: 1, loading: false };
		if (isPdf(f)) return void this.showPage(1);
		const url = (this.preview = URL.createObjectURL(f));
		if (this.tab !== 'photo') return;
		const img = new Image();
		img.onload = () => this.preview === url && this.#natural(img.naturalWidth, img.naturalHeight);
		img.src = url;
	}
	#natural(w: number, h: number) {
		Object.assign(this.media, { w, h });
		Object.assign(this.photo, { width: w, height: h });
	}

	async showPage(n: number) {
		const file = this.file;
		if (!file || !isPdf(file)) return;
		this.pages.loading = true;
		try {
			const doc = await openPdf(file);
			const at = Math.max(1, Math.min(doc.numPages, n));
			const canvas = await drawPage(doc, at, this.pdf.dpi);
			const blob = await toBlob(canvas, 'image/png');
			if (file !== this.file) return;
			this.pages = { count: doc.numPages, at, loading: false };
			this.#natural(canvas.width, canvas.height);
			URL.revokeObjectURL(this.preview);
			this.preview = blob ? URL.createObjectURL(blob) : '';
		} catch (e) {
			this.message = `could not show this PDF: ${reason(e)}`;
		} finally {
			this.pages.loading = false;
		}
	}

	async openFromCosmo(id: string, folder: string) {
		this.message = 'loading file from cosmo...';
		try {
			const res = await fetch(`/cosmo/api?action=download&id=${encodeURIComponent(id)}`);
			if (res.status === 401 || res.status === 403) throw new Error('sign in to cosmo to open drive files here');
			if (!res.ok) throw new Error(`could not load the drive file (${res.status})`);
			const named = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get('content-disposition') ?? '');
			const name = named ? decodeURIComponent(named[1]) : 'cosmo-file';
			const file = new File([await res.blob()], name, { type: (res.headers.get('content-type') || '').split(';')[0].trim() });
			this.load([file]);
			this.cosmo = { id, folder, file };
			this.message = `opened ${name} from cosmo; saving sends results back to its folder`;
		} catch (e) {
			this.message = reason(e);
		}
	}

	// ---------------------------------------------------------------- settings
	/** Everything on the open tab back to how it starts, format and quality too. */
	reset() {
		if (this.tab === 'photo') Object.assign(this.pdf, PDF_DEFAULTS);
		Object.assign(this[this.tab], { photo: PHOTO_OUTPUT, video: VIDEO_OUTPUT, audio: AUDIO_OUTPUT }[this.tab]);
		this[this.tab].format = this.#ownFormat(this.tab);
		this.#resetEdits();
	}
	#resetEdits() {
		this.cropping = false;
		if (this.tab === 'photo') Object.assign(this.photo, PHOTO_EDITS, { width: this.media.w, height: this.media.h });
		else if (this.tab === 'video') Object.assign(this.video, VIDEO_EDITS);
		else Object.assign(this.audio, AUDIO_EDITS);
	}
	/** Trims from or to where it's playing. */
	trimHere(end: 'trimStart' | 'trimEnd') {
		if (this.tab !== 'photo') this[this.tab][end] = this.media.time.toFixed(2);
	}

	/** What the photo's edits come to, leaving out how it's saved. Changes when a new preview is due. */
	photoKey = $derived.by(() => {
		const { format, quality, stripExif, ocr, ocrHint, ...edits } = $state.snapshot(this.photo);
		return JSON.stringify([flattensAlpha(format), edits, this.media.w, this.media.h]);
	});
	#bitmap: { file: File; it: Promise<ImageBitmap | null> } | null = null;
	#adjusted: { key: string; canvas: HTMLCanvasElement } | null = null;
	/** The photo with its edits, kept while neither changes: dragging quality only encodes again. */
	async adjusted(file: File, key: string): Promise<HTMLCanvasElement | null> {
		if (this.#bitmap?.file !== file) {
			this.#adjusted = null;
			this.#bitmap = { file, it: createImageBitmap(file).catch(() => null) };
		}
		const bitmap = await this.#bitmap.it;
		if (!bitmap) return null;
		if (this.#adjusted?.key !== key) this.#adjusted = { key, canvas: adjustPhoto(bitmap, this.photo, this.media) };
		return this.#adjusted.canvas;
	}

	// ---------------------------------------------------------------- converting
	#say = (pct: number, what: string) => void (this.progress = { pct, what });

	async convert(files = this.files) {
		if (!files.length) return void (this.message = 'select or drop a file first');
		this.busy = true;
		this.#say(0, 'starting...');
		const { tab, onRig } = this;
		const instead = this.engine === 'gpu' && !onRig ? ' (in this browser: the rig is not available)' : '';
		const photoJob: PhotoJob = { photo: this.photo, pdf: this.pdf, page: this.pages.at, natural: this.media, say: this.#say };
		try {
			// The rig works file by file, so putting them together happens here.
			if (tab === 'photo' && this.photo.format === 'pdf' && files.length > 1 && this.pdf.merge && !(this.photo.ocr && onRig)) {
				this.#add([await mergeToPdf(files, photoJob)]);
				return void (this.message = `merged ${files.length} files into 1 PDF`);
			}
			for (const [i, f] of files.entries()) {
				this.message = `${onRig ? 'rig' : 'browser'} working on ${files.length > 1 ? `${i + 1} of ${files.length}: ` : ''}${f.name}`;
				// If the rig can't do it, that's the answer. Quietly starting over here could take an hour.
				if (onRig) this.#add([await this.#onRig(f)]);
				else if (tab === 'photo') this.#add(await convertPhoto(f, photoJob));
				else if (tab === 'video') this.#add([await convertVideo(f, this.video, this.media.duration || undefined, this.#say)]);
				else this.#add([await convertAudio(f, this.audio, this.media.duration || undefined, this.#say)]);
			}
			this.message = `done (${files.length} file${files.length > 1 ? 's' : ''})${instead}`;
		} catch (e) {
			this.message = `error: ${reason(e)}`;
		} finally {
			this.busy = false;
			this.#say(0, '');
		}
	}
	async #onRig(file: File) {
		const settings = this.tab === 'photo' ? rigPhoto(this.photo, this.pdf, this.pages.at, this.media) : this.tab === 'video' ? rigVideo(this.video) : rigAudio(this.audio);
		try {
			return await convertOnRig({ file, kind: this.tab, settings, cosmoId: file === this.cosmo?.file ? this.cosmo.id : '', say: this.#say, onid: (id) => (this.rigJob = id) });
		} finally {
			this.rigJob = '';
		}
	}
	cancel() {
		this.#say(this.progress.pct, 'cancelling');
		return cancelOnRig(this.rigJob);
	}
	#add(made: Made[]) {
		this.made = [...made.reverse(), ...this.made];
		const heard = made.find((m) => m.text);
		if (heard) this.words = { text: heard.text!, srt: heard.srt ?? '', vtt: heard.vtt ?? '' };
	}
	addFrame(m: Made) {
		this.made = [m, ...this.made];
		this.message = `grabbed frame (${m.size})`;
	}

	// ---------------------------------------------------------------- one edit after another
	#swap(next: File) {
		const { cosmo } = this;
		this.files = this.files.with(this.at, next);
		this.pick(this.at);
		this.cosmo = cosmo;
	}
	/** Exports, then opens the result to edit further. */
	async apply() {
		const was = this.file;
		if (!was || this.busy) return;
		const count = this.made.length;
		await this.convert([was]);
		const added = this.made.length - count;
		if (added !== 1) {
			if (added > 1) this.message = 'exported; Apply only reloads single-file results (not multi-page PDFs)';
			return;
		}
		try {
			const [m] = this.made;
			const blob = await (await fetch(m.url)).blob();
			// The first name stays, so applying again and again doesn't pile up endings.
			const next = new File([blob], `${stem(was.name) || 'edited'}.${extOf(m.name) || 'bin'}`, { type: blob.type || was.type });
			this.before = [...this.before, was];
			this.#swap(next);
			this.#resetEdits();
			this.message = `applied: editing ${next.name} (${bytes(next.size)})`;
		} catch (e) {
			this.message = `exported, but could not reload it: ${reason(e)}`;
		}
	}
	undo() {
		const last = this.before.at(-1);
		if (!last || this.busy) return;
		this.before = this.before.slice(0, -1);
		this.#swap(last);
		this.message = `undid apply: back to ${last.name}`;
	}

	// ---------------------------------------------------------------- back to Cosmo
	/** What was saved, by result: the folder it went to, or null while it's on its way. */
	saved = $state<Record<string, string | null>>({});
	async save(key: string, content: () => Promise<Blob>, name: string, about: string) {
		if (key in this.saved) return;
		this.saved[key] = null;
		try {
			const form = new FormData();
			form.append('file', await content(), name);
			if (!this.cosmo) form.append('folder_name', 'Studio');
			else if (this.cosmo.folder) form.append('folder_id', this.cosmo.folder);
			form.append('source_device', 'studio');
			form.append('description', about.slice(0, 500));
			const res = await fetch('/cosmo/api', { method: 'POST', body: form });
			const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; files?: Array<{ folder_id?: string }> };
			if (!d.ok) throw new Error(d.error || `could not save (${res.status})`);
			this.saved[key] = d.files?.[0]?.folder_id ?? '';
			this.message = `saved ${name} to cosmo`;
		} catch (e) {
			delete this.saved[key];
			this.message = reason(e);
		}
	}
}
