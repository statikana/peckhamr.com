/** Studio's state for video and sound (pictures and PDFs: stack/): what's loaded, the settings, what's running and what came out. One per page. */
import { convertAudio, convertVideo, isPdf, stem, type Kind, type Made } from './convertHere';
import { extOf, mediaKindOf } from './convertFile';
import { defaultOutputFormat } from './defaultFormat';
import { cancelOnRig, convertOnRig } from './rigConvert';
import { AUDIO_EDITS, AUDIO_OUTPUT, VIDEO_EDITS, VIDEO_OUTPUT, rigAudio, rigVideo } from './settings';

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
	video = $state({ ...VIDEO_OUTPUT, ...VIDEO_EDITS });
	audio = $state({ ...AUDIO_OUTPUT, ...AUDIO_EDITS });

	tab = $state<'video' | 'audio'>('video');
	files = $state.raw<File[]>([]);
	at = $state(0);
	file = $derived<File | null>(this.files[this.at] ?? null);
	/** An address of the file, for the preview. */
	preview = $state('');
	/** The file as it is, whatever the settings: pixels, seconds, and where it's playing. */
	media = $state({ w: 0, h: 0, duration: 0, time: 0 });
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
		this.pick(0);
		// Results start out in the file's own format. Only on loading, so a format chosen for
		// several files stays while clicking between them.
		this[this.tab].format = this.#ownFormat(this.tab);
	}
	#ownFormat(kind: 'video' | 'audio') {
		const f = this.file;
		return f && kindOf(f) === kind ? defaultOutputFormat(f.name, f.type, kind) : { video: 'mp4', audio: 'mp3' }[kind];
	}

	pick(index: number) {
		this.at = index;
		const f = this.files[index];
		if (!f) return;
		URL.revokeObjectURL(this.preview);
		this.preview = '';
		this.tab = kindOf(f) === 'audio' ? 'audio' : 'video';
		this.media = { w: 0, h: 0, duration: 0, time: 0 };
		this.preview = URL.createObjectURL(f);
	}

	// ---------------------------------------------------------------- settings
	/** Everything on the open tab back to how it starts, format and quality too. */
	reset() {
		Object.assign(this[this.tab], { video: VIDEO_OUTPUT, audio: AUDIO_OUTPUT }[this.tab]);
		this[this.tab].format = this.#ownFormat(this.tab);
		this.#resetEdits();
	}
	#resetEdits() {
		if (this.tab === 'video') Object.assign(this.video, VIDEO_EDITS);
		else Object.assign(this.audio, AUDIO_EDITS);
	}
	/** Trims from or to where it's playing. */
	trimHere(end: 'trimStart' | 'trimEnd') {
		this[this.tab][end] = this.media.time.toFixed(2);
	}

	// ---------------------------------------------------------------- converting
	#say = (pct: number, what: string) => void (this.progress = { pct, what });

	async convert(files = this.files) {
		if (!files.length) return void (this.message = 'select or drop a file first');
		this.busy = true;
		this.#say(0, 'starting...');
		const { tab, onRig } = this;
		const instead = this.engine === 'gpu' && !onRig ? ' (in this browser: the rig is not available)' : '';
		try {
			for (const [i, f] of files.entries()) {
				this.message = `${onRig ? 'rig' : 'browser'} working on ${files.length > 1 ? `${i + 1} of ${files.length}: ` : ''}${f.name}`;
				// If the rig can't do it, that's the answer. Quietly starting over here could take an hour.
				if (onRig) this.#add([await this.#onRig(f)]);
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
		const settings = this.tab === 'video' ? rigVideo(this.video) : rigAudio(this.audio);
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
