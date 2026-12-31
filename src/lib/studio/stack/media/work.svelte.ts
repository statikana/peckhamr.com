/** What's being worked on, for a video or a sound: the files, their stack, what shows of it, and what's made. */
import { SvelteMap } from 'svelte/reactivity';
import { Editor } from '../editor.svelte.ts';
import type { Shown } from '../engine/engine.svelte.ts';
import { download } from '../save.ts';
import { keysOf, newStep, type Step } from '../stack.ts';
import type { Look } from '../ui/Card.svelte';
import type { Part } from '../ui/parts.ts';
import { Stage } from '../ui/stage.svelte.ts';
import { pixels, stem } from '../ui/words.ts';
import { mediaById, pictureOf, type MediaAction } from './actions.ts';
import { findOut } from './carry.ts';
import { readCues } from './cues.ts';
import { ffmpeg, fontUrls } from './ffmpeg.ts';
import type { Flow } from './flow.ts';
import { Item } from './item.svelte.ts';
import type { Looked, LookOrder, LookStep } from './look.worker.ts';
import { makeHere, makeOnRig, RIG_MOST, runner, type Going, type Made, type Words } from './make.ts';
import { plan } from './plan.ts';
import { Player } from './player.svelte.ts';
import { forRig } from './rig.ts';
import { MEDIA_PARTS } from './ui/parts.ts';
import { BIN } from './shape.ts';
import { clock, whenIs } from './time.ts';

const WHERE = 'peckhamr-studio-engine';
/** How long the quick look is. */
export const QUICK = 5;
/** A card's picture, at twice its size on the screen. */
const SMALL = 128;
/** More than a browser holds at once. */
const MOST = 1.5e9;

export class MediaWork {
	editor = new Editor();
	player = new Player();
	/** The picture of this moment, with the steps up to the open card. */
	shown = $state.raw<Shown | null>(null);
	stage: Stage;
	/** The picture after each step, small. The first is the file's own. */
	small = $state.raw<Array<ImageBitmap | null>>([]);
	items = $state.raw<Item[]>([]);
	item = $state.raw<Item | null>(null);
	cosmo = $state.raw<{ id: string; folder: string } | null>(null);
	owner = $state(false);
	rig = $state(false);
	/** What was heard, by the steps before it. */
	words = new SvelteMap<string, Words>();

	#plan(exact: boolean) {
		const { item } = this;
		if (!item?.known) return null;
		void item.news;
		return plan(item.id, this.editor.steps, item.known, item.shape, item.heard, { size: item.file.size, exact });
	}
	#exactly = $derived.by(() => this.#plan(true));
	/** The rig begins where a trim says. Here a copied picture may have to begin a bit before that. */
	planned = $derived.by(() => (this.where === 'rig' || this.#exactly?.video !== 'copy' ? this.#exactly : this.#plan(false)));
	all = $derived(this.planned?.all ?? []);
	key = $derived(this.item ? (keysOf(this.item.id, this.editor.steps).at(-1) ?? this.item.id) : '');
	step = $derived(this.editor.steps[this.editor.at] as Step | undefined);
	#mine = $derived.by(() => {
		void this.editor.open;
		const mine = $state<Part['mine']>({});
		return mine;
	});
	part = $derived.by<Part<MediaWork> | null>(() => {
		const { step } = this;
		if (!step || !this.all.length) return null;
		const { id } = step;
		const { w, h } = this.flowAt(this.editor.at);
		return { step, set: (values, more) => this.editor.set(id, values, more), stage: this.stage, size: { w, h }, mine: this.#mine, work: this };
	});
	flowAt = (at: number): Flow => this.all[Math.min(at, this.all.length - 1)].flow;

	/** After how many steps it's seen. */
	at = $derived.by(() => {
		if (this.stage.holding || this.editor.open === 'file') return 0;
		if (!this.step) return this.editor.steps.length;
		const shows = this.stage.picking?.before ? 'before' : (MEDIA_PARTS[this.step.do]?.shows?.(this.#mine) ?? 'after');
		return shows === 'before' ? this.editor.at : this.editor.at + 1;
	});
	flow = $derived(this.all.length ? this.flowAt(this.at) : null);

	constructor() {
		const self = this;
		this.stage = new Stage({
			get shown() {
				return self.shown;
			}
		});
		this.player.onframe = () => this.#frame();
		try {
			if (localStorage.getItem(WHERE) === 'local') this.#prefers.video = 'here';
		} catch {
			// A private window.
		}
	}

	load(files: File[], steps: Step[] = [], cosmo: MediaWork['cosmo'] = null) {
		this.stop();
		for (const item of this.items) item.close();
		this.items = files.map((f) => new Item(f));
		this.item = this.items[0];
		this.cosmo = cosmo;
		this.words.clear();
		this.editor.reset(steps);
		this.#forget();
	}
	show(item: Item) {
		this.item = item;
		this.#forget();
	}
	leaveOut() {
		const at = this.items.indexOf(this.item!);
		if (this.items.length < 2) return;
		this.item!.close();
		this.items = this.items.toSpliced(at, 1);
		this.show(this.items[Math.min(at, this.items.length - 1)]);
	}
	shift(by: -1 | 1) {
		const at = this.items.indexOf(this.item!);
		if (this.items[at + by]) this.items = this.items.with(at, this.items[at + by]).with(at + by, this.item!);
	}
	#forget() {
		this.stop();
		this.player.pause();
		this.player.time = 0;
		this.shown = null;
		this.small = [];
		this.made = this.quick = null;
		this.failed = '';
		this.stage.view.all();
	}

	/** Set to what suits it there. */
	add(action: MediaAction, at = this.editor.steps.length) {
		const { item } = this;
		const step = this.editor.add(action, { at });
		if (item?.known) this.#suit(step, item);
		// The first file waits for the converter, 31 MB: someone has added a step by then.
		else void item?.ready.then(() => item === this.item && this.#suit(step, item));
		return step;
	}
	#suit(step: Step, item: Item) {
		const at = this.editor.steps.findIndex((s) => s.id === step.id);
		if (at < 0 || !item.known) return;
		const before = this.flowAt(at);
		const now = Math.round(this.player.time * 100) / 100;
		const better: Record<string, object> = {
			// From here on, or the whole of it.
			trim: { from: now > 0.05 && now < before.duration - 0.05 ? now : 0, to: Math.round(before.duration * 100) / 100 },
			still: { at: now },
			resize: { how: 'shortest', shortest: Math.min(before.w, before.h) > 720 ? 720 : Math.min(before.w, before.h) > 480 ? 480 : 360 },
			encode: { to: before.video ? 'mp4' : 'mp3' },
			loudness: { to: before.video || item.known.audio?.channels === 1 ? -16 : -14 },
			fps: { fps: before.fps > 30.5 ? 30 : 15 },
			channels: { to: before.channels === 1 ? 'stereo' : 'mono' },
			fade: { picture: before.video }
		};
		this.editor.better(step, (better[step.do] as Record<string, unknown>) ?? {});
	}

	// ---------------------------------------------------------------- what's seen
	#worker: Worker | null = null;
	#waiting = new Map<number, (it: Looked) => void>();
	#asked = 0;
	#busy = false;
	#again = false;
	#fonts: string[] = [];

	#look(order: Omit<LookOrder, 'id' | 'fonts'>): Promise<Looked> {
		if (!this.#worker) {
			this.#worker = new Worker(new URL('./look.worker.ts', import.meta.url), { type: 'module' });
			this.#worker.onmessage = ({ data }: MessageEvent<Looked>) => (this.#waiting.get(data.id)?.(data), this.#waiting.delete(data.id));
		}
		const id = ++this.#asked;
		return new Promise((done) => {
			this.#waiting.set(id, done);
			this.#worker!.postMessage({ ...order, id, fonts: this.#fonts } satisfies LookOrder, [order.frame]);
		});
	}
	/** The steps for the picture, each with what it needs to know of this moment of the file. */
	#steps(to: number, at: number): LookStep[] {
		return this.editor.steps.slice(0, to).map(({ do: does, values, on }, i): LookStep => {
			const { flow, problem } = this.all[i + 1];
			if (!on || problem) return { do: '', values };
			const t = whenIs(flow.pieces, at, at + 0.02)[0]?.[0];
			if (does === 'subtitles') return { do: does, values, words: t === undefined ? undefined : readCues(values.srt as string).find((c) => c.from <= t && t < c.to)?.text };
			if (does === 'fade') return { do: does, values, dim: t === undefined || !flow.dim ? undefined : values.picture ? flow.dim[Math.min(flow.dim.length - 1, Math.floor(t / BIN))] : undefined };
			return { do: pictureOf.has(does) ? does : '', values };
		});
	}
	#idle: ReturnType<typeof setTimeout> | undefined;

	/** Another frame, or the same with other steps. When it can't keep up, frames are left out. */
	#frame() {
		if (this.#busy) return void (this.#again = true);
		this.#busy = true;
		void this.#draw().catch(() => {}).finally(() => {
			this.#busy = false;
			if (this.#again) ((this.#again = false), this.#frame());
		});
		if (!this.player.playing) (clearTimeout(this.#idle), (this.#idle = setTimeout(() => void this.#cards().catch(() => {}), 120)));
	}
	/** What's there now, at most so large. */
	async #grab(most: number, at: number): Promise<ImageBitmap | null> {
		const { el } = this.player;
		const { video } = this.item!.known!;
		if (this.player.can === false) return this.#slowly(most, at);
		if (el.readyState < 2 || !el.videoWidth || !video) return null;
		const k = Math.min(1, most / Math.max(el.videoWidth, el.videoHeight));
		return createImageBitmap(el, { resizeWidth: Math.max(1, Math.round(el.videoWidth * k)), resizeHeight: Math.max(1, Math.round(el.videoHeight * k)), resizeQuality: 'medium' });
	}
	#kept: { key: string; blob: Blob } | null = null;
	/** The browser can't play it, but ffmpeg can take one picture out of it. */
	async #slowly(most: number, at: number): Promise<ImageBitmap> {
		const { item } = this;
		const key = `${item!.id} ${at.toFixed(2)}`;
		if (this.#kept?.key !== key) {
			const { w, h } = item!.known!.video!;
			const k = Math.min(1, 1280 / Math.max(w, h));
			const { out } = await ffmpeg({ args: ['-ss', Math.max(0, Math.min(at, item!.known!.duration - 0.1)).toFixed(3), '-i', '/in/file', '-map', '0:V:0', '-frames:v', '1', '-vf', `scale=${Math.round(w * k)}:${Math.round(h * k)}`, '-update', '1', 'frame.png'], out: 'frame.png' }, { file: item!.file });
			this.#kept = { key, blob: out! };
		}
		const { blob } = this.#kept;
		const all = await createImageBitmap(blob);
		const k = Math.min(1, most / Math.max(all.width, all.height));
		return createImageBitmap(all, { resizeWidth: Math.max(1, Math.round(all.width * k)), resizeHeight: Math.max(1, Math.round(all.height * k)) });
	}
	async #draw() {
		const { item, final, flow } = this;
		if (!item?.known?.video || !flow) return;
		const { stageW, stageH, dense, zoom } = this.stage.view;
		const longest = Math.max(stageW, stageH) * dense;
		const most = this.player.playing ? Math.min(960, longest) : Math.min(1920, longest * Math.min(2, zoom));
		const { at } = this.player;
		const frame = await this.#grab(Math.max(320, most), at);
		if (!frame || item !== this.item) return;
		const { w, h } = item.known.video;
		const steps = final ? [] : this.#steps(this.at, at);
		const it = steps.some((s) => s.do) ? await this.#look({ frame, w, h, steps, each: false }) : { pictures: [frame], w: final ? final.w : w, h: final ? final.h : h };
		if (item !== this.item) return;
		const [picture] = it.pictures;
		if (!picture) return;
		const last = this.shown?.picture;
		this.shown = { key: this.key, picture, w: it.w, h: it.h, rough: false };
		// The stage may still be drawing it.
		setTimeout(() => last?.close(), 200);
	}
	async #cards() {
		const { item, final } = this;
		// The finished file has the steps in it already.
		if (!item?.known?.video || !this.all.length || (final && this.small.length === this.all.length)) return;
		const { at } = this.player;
		const frame = await this.#grab(SMALL * 2, at);
		if (!frame) return;
		const { w, h } = item.known.video;
		const { pictures } = await this.#look({ frame, w, h, steps: this.#steps(this.editor.steps.length, at), each: true });
		if (item !== this.item) return;
		const old = this.small;
		this.small = pictures;
		setTimeout(() => old.forEach((b) => b?.close()), 200);
	}

	/** Tells the player what's to be seen. For an $effect: it does this whenever one of these changes. */
	look() {
		const { item, flow, final, at, step } = this;
		if (!item?.known || !flow || !item.url) return;
		if (step?.do === 'subtitles' || this.editor.steps.some((s) => s.do === 'subtitles')) void fontUrls().then((f) => (this.#fonts = f));
		const { from, to, keep } = (step?.do === 'trim' ? step.values : {}) as { from: number; to: number; keep: string };
		const range = step?.do === 'trim' && step.on && at === this.editor.at ? { from, to: to || flow.duration, keep: keep === 'keep' } : undefined;
		return () => {
			if (final) this.player.show({ url: final.url, pieces: [{ from: 0, to: final.duration, rate: 1 }], gain: null, bands: [], along: false, silent: false, picture: final.w > 0 });
			else this.player.show({ url: item.url, pieces: flow.pieces, gain: flow.gain, bands: flow.bands, along: this.editor.steps.slice(0, at).some((s) => s.on && s.do === 'speed' && s.values.pitch === 'along'), silent: !flow.audio, picture: !!item.known!.video, range });
			this.#frame();
		};
	}

	card = (step: Step, at: number): Look => {
		const [was, is] = [this.all[at], this.all[at + 1]];
		const action = mediaById.get(step.do)!;
		if (!was || !is) return { bare: true, picture: undefined, size: '', problem: '', note: '', busy: !this.item?.problem };
		const [a, b] = [was.flow, is.flow];
		const changed = step.on && !is.problem ? [Math.abs(a.duration - b.duration) > 0.005 && !b.still && clock(b.duration), b.video && (a.w !== b.w || a.h !== b.h) && pixels(b.w, b.h), b.video && Math.abs(a.fps - b.fps) > 0.01 && `${Math.round(b.fps * 100) / 100} fps`] : [];
		const listening = (action.id === 'pauses' && b.waits) || (action.id === 'loudness' && !b.note && !is.problem);
		return {
			bare: !this.item?.known?.video,
			picture: b.video && this.item?.known?.video ? this.small[at + 1] : undefined,
			// A video's sound only shows where something is done to it.
			shape: b.audio && b.shape && (!b.video || action.group === 'Sound' || action.id === 'pauses') ? b.shape : undefined,
			size: changed.filter(Boolean).join(' · ') || (listening && step.on ? 'Listening first…' : ''),
			problem: is.problem,
			note: step.on && !is.problem ? [b.note, action.later].filter(Boolean).join('. ') : '',
			busy: false
		};
	};

	// ---------------------------------------------------------------- the finished file
	made = $state.raw<Made | null>(null);
	/** The first seconds of it, to see how it gets. */
	quick = $state.raw<Made | null>(null);
	going = $state.raw<(Going & { kind: 'made' | 'quick' }) | null>(null);
	failed = $state('');
	/** What the person wants, where there's a choice. A sound is quick here, so the rig isn't bothered with it unless that's asked for. */
	#prefers = $state<{ video: 'rig' | 'here'; sound: 'rig' | 'here' }>({ video: 'rig', sound: 'here' });
	prefers = $derived.by(() => this.#prefers[this.#exactly?.video ? 'video' : 'sound']);
	#stopper: AbortController | null = null;

	/** Why it isn't done on the rig, or ''. */
	forRig = $derived.by(() => {
		const { item } = this;
		const planned = this.#exactly;
		if (!this.owner || !item?.known || !planned) return null;
		const sent = forRig(this.editor.steps, planned.all, item.known);
		if (!sent.why && !this.cosmoId && item.file.size > RIG_MOST) return { why: 'It takes more than 100 MB only out of Cosmo' };
		return this.rig ? sent : { why: 'It’s off' };
	});
	/** The rig can read it from its own disk. */
	get cosmoId() {
		return this.items.length === 1 && this.item?.file.size === this.item?.size ? (this.cosmo?.id ?? '') : '';
	}
	where = $derived<'rig' | 'here'>(this.forRig && !this.forRig.why && this.prefers === 'rig' && !this.#exactly?.same ? 'rig' : 'here');
	prefer(where: 'rig' | 'here') {
		if (where !== this.where) this.stop(), (this.made = null);
		if (!this.#exactly?.video) return void (this.#prefers.sound = where);
		this.#prefers.video = where;
		try {
			localStorage.setItem(WHERE, where === 'here' ? 'local' : 'gpu');
		} catch {
			// A private window.
		}
	}
	current = $derived(!!this.made && this.made.key === this.key);
	/** The finished file plays instead, when it's there and it's what one looks at. */
	final = $derived.by(() => {
		if (this.editor.open !== 'result' || this.stage.holding || this.planned?.same) return null;
		const it = this.current ? this.made! : this.quick?.key === this.key ? this.quick : null;
		return it && !['png', 'jpg', 'gif'].includes(it.to) && this.#plays(it) ? it : null;
	});
	/** No player plays a GIF, but any page shows it. */
	gif = $derived.by(() => {
		if (this.editor.open !== 'result' || this.stage.holding) return '';
		const it = this.current ? this.made : this.quick?.key === this.key ? this.quick : null;
		return it?.to === 'gif' ? it.url : '';
	});
	#plays = (m: Made) => m.by === 'here' && !!this.player.el.canPlayType(m.w ? { webm: 'video/webm', mkv: 'video/x-matroska' }[m.to as string] ?? 'video/mp4' : { mp3: 'audio/mpeg', m4a: 'audio/mp4', opus: 'audio/ogg; codecs=opus', ogg: 'audio/ogg; codecs=vorbis', wav: 'audio/wav', flac: 'audio/flac' }[m.to as string] ?? '');
	/** What's made without being asked for: a sound, a single picture. A video takes too long for that. */
	byItself = $derived(!!this.planned && this.where === 'here' && !this.planned.waits && (!this.planned.video || this.planned.same || !!this.planned.all.at(-1)?.flow.still));
	/** What this browser has no room for. */
	tooMuch = $derived.by(() => {
		const { planned: p, item } = this;
		if (!p || !item || p.same || this.where === 'rig') return '';
		const part = Math.min(1, p.duration / Math.max(0.1, item.known!.duration));
		const size = p.most || (p.video === 'copy' ? item.file.size * part : p.to === 'wav' ? p.duration * item.known!.audio!.rate * item.known!.audio!.channels * 2 : 0);
		return size > MOST ? `That’s about ${(size / 1e9).toFixed(1)} GB, more than this browser can hold at once. Trim it, or make it smaller` : '';
	});
	/** Seconds it takes here, going by the quick look. */
	guess = $derived(this.quick && this.planned?.video === 'anew' && this.quick.duration ? (this.quick.took / this.quick.duration) * this.planned.duration : 0);

	async #run<T>(kind: 'made' | 'quick', work: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
		this.stop();
		this.failed = '';
		const stopper = (this.#stopper = new AbortController());
		this.going = { what: 'Starting', done: 0, left: 0, kind };
		try {
			return await work(stopper.signal);
		} catch (err) {
			if (!stopper.signal.aborted) this.failed = (err as Error).message;
		} finally {
			if (this.#stopper === stopper) ((this.going = null), (this.#stopper = null));
		}
	}
	make = async () => {
		const { item, planned, key, where, forRig: sent } = this;
		const { steps } = this.editor;
		if (!item || !planned || this.tooMuch) return;
		const made = await this.#run('made', (signal) => {
			const say = (g: Going) => signal.aborted || (this.going = { ...g, kind: 'made' });
			return where === 'rig' && sent && !sent.why ? makeOnRig(item, sent as Extract<typeof sent, { why: '' }>, planned, key, this.cosmoId, signal, say) : makeHere(item, steps, key, { signal, say });
		});
		if (!made || item !== this.item) return;
		this.made = made;
	};
	lookQuickly = async () => {
		const { item, key } = this;
		const { steps } = this.editor;
		if (!item) return;
		const quick = await this.#run('quick', (signal) => makeHere(item, steps, key, { signal, quick: QUICK, say: (g) => signal.aborted || (this.going = { ...g, kind: 'quick' }) }));
		if (!quick || item !== this.item) return;
		this.quick = quick;
		this.editor.open = 'result';
		this.player.time = 0;
	};
	stop = () => {
		this.#stopper?.abort(new Error('stopped'));
		this.#stopper = null;
		this.going = null;
	};
	/** The picture that's there, as it is after the steps, as a PNG. */
	savePicture = async () => {
		const { item, at, player, final } = this;
		if (!item?.known || final) return void (this.editor.open = 'result');
		const steps = this.editor.steps.slice(0, at).filter((s) => s.do !== 'encode' && s.do !== 'still');
		const still = (at: number) => newStep(mediaById.get('still')!, { at });
		// Straight to the moment in the file, and only then what's done to the picture. What's said depends on the time before it.
		const all = steps.some((s) => s.on && s.do === 'subtitles') ? [...steps, still(player.time)] : [still(player.at), ...steps.filter((s) => pictureOf.has(s.do))];
		try {
			const made = await this.#run('made', (signal) => makeHere(item, all, 'picture', { signal }));
			if (made) (download(await made.blob(), `${stem(item.name)} ${clock(player.at, 2).replaceAll(':', '.')}.png`), URL.revokeObjectURL(made.url));
		} catch (err) {
			this.failed = (err as Error).message;
		}
	};
	/** Finds out in the background what the cards want to know. For an $effect. */
	learn(): (() => void) | undefined {
		const { item, planned } = this;
		if (!item?.known || !planned?.wants) return;
		const stopper = new AbortController();
		const { steps } = this.editor;
		const timer = setTimeout(() => {
			const run = runner(item, stopper.signal);
			findOut(run, () => plan(item.id, steps, item.known!, item.shape, item.heard), item.heard).then(() => item.news++, (err: Error) => stopper.signal.aborted || (this.failed = err.message));
		}, 500);
		return () => (clearTimeout(timer), stopper.abort(new Error('stopped')));
	}

	close() {
		this.stop();
		this.player.close();
		this.#worker?.terminate();
		this.#worker = null;
		for (const item of this.items) item.close();
		this.items = [];
		this.item = null;
	}
}
