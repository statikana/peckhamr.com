/**
 * How a video or sound stands after some of its steps: its size, which moment of the file comes when, how
 * loud it is, and the ffmpeg filters that make it so. Each action changes this one thing (actions.ts), so
 * what a card says and what ffmpeg is told can't differ. No DOM in here.
 */
import { CannotDo, type Picture, type PictureAction } from '../action.ts';
import type { Known } from './known.ts';
import * as shapes from './shape.ts';
import { BIN, type Shape } from './shape.ts';
import * as time from './time.ts';
import type { Piece } from './time.ts';

/** A filter that's the same in ffmpeg and in the browser's own sound (BiquadFilterNode), so it can be heard at once. */
export interface Band {
	type: 'highpass' | 'lowpass' | 'lowshelf' | 'highshelf' | 'peaking';
	hz: number;
	db?: number;
	q?: number;
}
/** What only ffmpeg can find out, by what was asked: loudnorm's numbers for the sound that comes into a step, or where a copied cut begins. */
export type Heard = Map<string, Record<string, string>>;
export interface Wants {
	key: string;
	args(input: string): string[];
	/** From what it said. */
	read(lines: string[]): Record<string, string>;
}

/** What a filter that has to hold everything at once may take. */
const ROOM = 700e6;
const n = (x: number, places = 4) => String(Number(x.toFixed(places)));
/** Between single quotes, commas in an expression stay together. */
const quoted = (e: string) => `'${e}'`;

export class Flow {
	known: Known;
	w = 0;
	h = 0;
	fps = 0;
	video: boolean;
	audio: boolean;
	rate: number;
	channels: number;
	pieces: Piece[];
	/** How loud it is. Null until it was listened to. */
	shape: Shape | null;
	/** How much louder than in the file, for each `BIN` of time. */
	gain: Shape;
	/** How much of the picture is left, where it fades. */
	dim: Shape | null = null;
	bands: Band[] = [];
	/** One picture instead of a video: from this moment. */
	still = false;
	/** Which part of the file is read at all. */
	seek: { from: number; to: number } | null = null;
	/** ffmpeg's filters so far. Nothing in it: that part of the file can be copied as it is. */
	v: string[] = [];
	a: string[] = [];
	files = new Map<string, string>();
	/** What it has to be listened to for, before it can be made. */
	wants: Wants | null = null;
	/** It can't be known yet how long it gets. */
	waits = false;
	exact = false;
	note = '';
	/** The picture is copied, so it can only begin where there's a whole one. */
	copied: boolean;
	private heard: Heard;
	private key = '';
	/** A step before counted on the time as it was, so the start can't just be skipped. */
	private isTimed = false;
	private rgb = false;
	/** Its colors were written anew, so the file has to say how. */
	private wasRgb = false;
	private matrix: 'bt709' | 'smpte170m' = 'bt709';
	private colors: Array<[PictureAction, unknown]> = [];

	constructor(known: Known, shape: Shape | null, heard: Heard, copied = false) {
		this.copied = copied;
		this.known = known;
		this.shape = shape;
		this.heard = heard;
		this.video = !!known.video;
		this.audio = !!known.audio;
		if (known.video) {
			this.w = known.video.w;
			this.h = known.video.h;
			this.fps = known.video.fps;
			this.matrix = known.video.matrix;
		}
		this.rate = known.audio?.rate ?? 0;
		this.channels = known.audio?.channels ?? 0;
		this.pieces = [{ from: 0, to: known.duration, rate: 1 }];
		this.gain = new Float32Array(Math.max(1, Math.round(known.duration / BIN))).fill(1);
	}
	get duration() {
		return time.lengthOf(this.pieces);
	}
	/** The next step's own state, with the one before left as it was. */
	next(key: string): Flow {
		const it: Flow = Object.assign(Object.create(Flow.prototype), this);
		return Object.assign(it, { v: [...this.v], a: [...this.a], bands: [...this.bands], files: new Map(this.files), colors: [...this.colors], note: '', key });
	}

	// ---------------------------------------------------------------- the picture
	/** Filters for the picture. The first ones also bring what's odd about the file in order. */
	picture(...filters: string[]) {
		this.flush();
		this.begin();
		this.v.push(...filters);
	}
	private begin() {
		if (this.v.length) return;
		const v = this.known.video!;
		if (v.oblong) this.v.push(`scale=${v.w}:${v.h}`, 'setsar=1');
		if (v.hdr) {
			// Down to what every screen shows. The order is given: light has to be added up as light.
			this.v.push('zscale=t=linear:npl=203', 'format=gbrpf32le', 'zscale=p=bt709', 'tonemap=hable:desat=0', 'zscale=t=bt709:m=bt709:r=tv', 'format=yuv420p');
			this.matrix = 'bt709';
		}
	}
	/** An action that changes each color by itself. Several in a row become one table. */
	color(action: PictureAction, values: unknown) {
		this.colors.push([action, values]);
	}
	private flush() {
		if (!this.colors.length) return;
		const colors = this.colors.splice(0);
		this.begin();
		const name = `colors${this.files.size}.cube`;
		this.files.set(name, cube(colors));
		this.toRgb();
		this.v.push(`lut3d=file=${name}:interp=tetrahedral`);
	}
	private toRgb() {
		if (!this.rgb) this.v.push(`scale=in_color_matrix=${this.matrix}`, 'format=gbrp');
		this.rgb = this.wasRgb = true;
	}
	private fromRgb(): string[] {
		if (!this.rgb) return [];
		this.rgb = false;
		return [`scale=out_color_matrix=${this.matrix}:out_range=tv`];
	}
	/** For what would smear colors more than light: those are kept in half the size. */
	full() {
		this.flush();
		this.begin();
		this.toRgb();
	}
	size(w: number, h: number) {
		this.w = w;
		this.h = h;
	}
	/** The picture's filters with what every player needs at the end. */
	ready(even: boolean): string[] {
		this.flush();
		if (!this.v.length) this.begin();
		const all = [...this.v];
		if (even && (this.w % 2 || this.h % 2)) {
			this.size(Math.max(2, this.w - (this.w % 2)), Math.max(2, this.h - (this.h % 2)));
			all.push(`crop=${this.w}:${this.h}:0:0`);
		}
		if (even) all.push(...this.fromRgb(), 'format=yuv420p', ...(this.wasRgb ? [`setparams=range=tv:colorspace=${this.matrix}:color_primaries=${this.matrix}:color_trc=${this.matrix}`] : []));
		return all;
	}
	get paints() {
		return this.v.length > 0 || this.colors.length > 0;
	}

	// ---------------------------------------------------------------- the sound
	sound(...filters: string[]) {
		// Holes in a phone's recording are filled, or everything after them would come too early.
		if (!this.a.length) this.a.push('aresample=async=1:first_pts=0');
		this.a.push(...filters);
	}
	band(...bands: Band[]) {
		this.bands.push(...bands);
		const names = { highpass: 'highpass', lowpass: 'lowpass', lowshelf: 'bass', highshelf: 'treble', peaking: 'equalizer' };
		// The browser's shelves have a fixed slope; ffmpeg's is told to be the same.
		this.sound(...bands.map((b) => `${names[b.type]}=f=${b.hz}${b.type.endsWith('shelf') ? ':t=s:w=1' : `:t=q:w=${b.q ?? 0.707}`}${b.db === undefined ? '' : `:g=${b.db}`}`));
	}
	louder(by: (seconds: number) => number) {
		this.gain = shapes.times(this.gain, by);
		this.shape &&= shapes.times(this.shape, by).map((v) => Math.min(1, v));
	}
	/** Two passes: the first only listens. Until then the second can't be written. */
	loudness(target: number) {
		const to = `loudnorm=I=${target}:TP=-1.5:LRA=50`;
		const heard = this.heard.get(this.key);
		if (!heard) {
			const args = ['-map', '0:a:0', '-af', [...this.a, `${to}:print_format=json`].join(','), '-f', 'null', '-'];
			this.wants ??= { key: this.key, args: (name) => [...this.input(name), ...args], read: measured };
		}
		const all = heard ? `:measured_I=${heard.input_i}:measured_TP=${heard.input_tp}:measured_LRA=${heard.input_lra}:measured_thresh=${heard.input_thresh}:offset=${heard.target_offset}:linear=true` : '';
		// It works at a very high rate inside, and would leave it that way.
		this.sound(`${to}${all}`, `aresample=${this.rate}`);
		return heard;
	}

	// ---------------------------------------------------------------- time
	/** Something that depends on how much time has passed. */
	timed() {
		this.isTimed = true;
	}
	/** The file, from where it's needed to where it's needed. */
	input(name: string): string[] {
		const { from, to } = this.seek ?? { from: 0, to: this.known.duration };
		return [...(from ? ['-ss', from.toFixed(3)] : []), ...(to < this.known.duration ? ['-t', (to - from).toFixed(3)] : []), '-i', name];
	}
	private curves(change: (s: Shape) => Shape) {
		this.shape &&= change(this.shape);
		this.gain = change(this.gain);
		this.dim &&= change(this.dim);
	}
	/** The last moment before this with a whole picture, or this one while nobody looked. */
	private whole(from: number): number {
		const key = `whole ${from}`;
		const found = this.heard.get(key);
		if (found) return Number(found.at);
		this.wants ??= {
			key,
			args: (name) => ['-ss', from.toFixed(3), '-i', name, '-map', '0:V:0', '-c', 'copy', '-frames:v', '1', '-avoid_negative_ts', 'disabled', '-f', 'framecrc', '-'],
			read: (lines) => ({ at: String(Math.max(0, from + began(lines))) })
		};
		return from;
	}
	/** Only these stretches, one after the other. */
	keep(ranges: Array<[number, number]>) {
		const all = this.duration;
		const step = this.audio ? 256 / this.rate : 0;
		// On the sound's own grid, so that picture and sound lose exactly the same.
		const grid = (s: number) => (step && ranges.length > 1 ? Math.round(s / step) * step : s);
		const parts = ranges.map(([a, b]): [number, number] => [grid(Math.max(0, a)), b >= all - 1e-3 ? all : grid(b)]).filter(([a, b]) => b - a > 0.001);
		if (!parts.length) throw new CannotDo('That would leave nothing');
		if (this.copied && parts.length === 1 && !this.isTimed && parts[0][0]) parts[0] = [this.whole(parts[0][0]), parts[0][1]];
		const [[from, to]] = parts;
		if (parts.length === 1 && !from && to === all) return;
		if (parts.length === 1 && !this.isTimed && !this.seek) {
			// Nothing before it cares: the file is only read from there on.
			this.seek = { from, to };
			this.isTimed = true;
		} else if (parts.length === 1) {
			if (this.video) this.picture(`trim=start=${n(from)}:end=${n(to)}`, `setpts=PTS-${n(from)}/TB`);
			if (this.audio) this.sound(`atrim=start=${n(from, 6)}:end=${n(to, 6)}`, 'asetpts=PTS-STARTPTS');
		} else {
			const holes = parts.slice(1).map(([a], i) => [a, a - parts[i][1]] as const);
			if (this.video) {
				const inside = parts.map(([a, b]) => `gte(t,${n(a - 0.0005)})*lt(t,${n(b - 0.0005)})`).join('+');
				const gone = [...(parts[0][0] ? [n(parts[0][0])] : []), ...holes.map(([a, long]) => `gte(T,${n(a - 0.0005)})*${n(long)}`)].join('+');
				this.picture(`select=${quoted(inside)}`, `setpts=${quoted(`PTS-(${gone})/TB`)}`);
			}
			if (this.audio) {
				const inside = parts.map(([a, b]) => `gte(n,${Math.round(a / step)})*lt(n,${b === all ? 1e9 : Math.round(b / step)})`).join('+');
				this.sound('asetnsamples=n=256:p=0', `aselect=${quoted(inside)}`, 'asetpts=N/SR/TB');
			}
		}
		this.isTimed = true;
		this.pieces = parts.flatMap(([a, b]) => time.between(this.pieces, a, b));
		this.curves((s) => shapes.joined(parts.map(([a, b]) => shapes.cutOut(s, a, b))));
	}
	faster(rate: number, pitch: boolean) {
		this.timed();
		if (this.video) {
			// Faster, some pictures are left out. Slower, there are fewer in a second, and the file has to say so.
			this.fps = Math.min(this.fps, this.fps * rate);
			this.picture(`setpts=PTS/${n(rate)}`, `fps=${n(this.fps)}`);
		}
		if (this.audio) this.sound(...(pitch ? [`asetrate=${Math.round(this.rate * rate)}`, `aresample=${this.rate}`] : tempo(rate)));
		this.pieces = time.faster(this.pieces, rate);
		this.curves((s) => shapes.faster(s, rate));
	}
	/** Another pitch in the same time. */
	shift(by: number) {
		this.sound(`asetrate=${Math.round(this.rate * by)}`, `aresample=${this.rate}`, ...tempo(1 / by));
	}
	backwards() {
		const { duration } = this;
		const needs = Math.max(this.video ? duration * this.fps * this.w * this.h * 1.5 : 0, this.audio ? duration * this.rate * this.channels * 4 : 0);
		if (needs > ROOM) throw new CannotDo(`Backwards, all of it has to be in memory at once. There’s room for ${Math.floor((duration * ROOM) / needs)} seconds: trim it${this.video ? ' or make it smaller' : ''} before this`);
		this.timed();
		if (this.video) {
			this.flush();
			// Half as much to hold.
			this.picture(...this.fromRgb(), 'format=yuv420p', 'reverse');
		}
		if (this.audio) this.sound('areverse');
		this.pieces = time.backwards(this.pieces);
		this.curves((s) => s.slice().reverse());
	}
	fade(seconds: { in: number; out: number }, picture: boolean) {
		const { duration } = this;
		const by = (t: number) => Math.max(0, Math.min(1, seconds.in ? t / seconds.in : 1, seconds.out ? (duration - t) / seconds.out : 1));
		const both = (name: string) => [seconds.in && `${name}=t=in:st=0:d=${n(seconds.in)}`, seconds.out && `${name}=t=out:st=${n(Math.max(0, duration - seconds.out))}:d=${n(seconds.out)}`].filter((f): f is string => !!f);
		this.timed();
		if (this.audio) {
			// Straight up and down, as it's drawn.
			this.sound(...both('afade').map((f) => `${f}:curve=tri`));
			this.louder(by);
		}
		if (this.video && picture) {
			this.picture(...both('fade'));
			this.dim = shapes.times(this.dim ?? new Float32Array(this.gain.length).fill(1), by);
		}
	}
}

/** loudnorm's answer is in what it says, as JSON. */
function measured(lines: string[]): Record<string, string> {
	const it = /\{[^{}]*"input_i"[^{}]*\}/.exec(lines.join('\n'))?.[0];
	if (!it) throw new Error('It couldn’t be listened to');
	return JSON.parse(it);
}
/** When the first picture comes, seen from where it was asked to begin: 0 or less. */
function began(lines: string[]): number {
	const [, num, den] = /^#tb 0: (\d+)\/(\d+)/m.exec(lines.join('\n')) ?? [];
	const pts = lines.find((l) => /^0,/.test(l))?.split(',')[2];
	return num && pts ? Math.min(0, (Number(pts) * Number(num)) / Number(den)) : 0;
}

/** One of ffmpeg's does half to twice as fast. */
export function tempo(rate: number): string[] {
	const all: string[] = [];
	for (; rate > 2.0001; rate /= 2) all.push('atempo=2');
	for (; rate < 0.4999; rate *= 2) all.push('atempo=0.5');
	return Math.abs(rate - 1) > 1e-4 ? [...all, `atempo=${n(rate, 6)}`] : all;
}

/** What some color actions do to every color, as a table for ffmpeg: made by the actions themselves, so both give the same picture. */
const SIDE = 33;
function cube(actions: Array<[PictureAction, unknown]>): string {
	const data = new Uint8ClampedArray(SIDE ** 3 * 4);
	for (let i = 0; i < SIDE ** 3; i++) data.set([i % SIDE, Math.floor(i / SIDE) % SIDE, Math.floor(i / SIDE / SIDE)].map((v) => (v * 255) / (SIDE - 1)).concat(255), i * 4);
	let p: Picture = { data, w: SIDE * SIDE, h: SIDE, fullW: SIDE * SIDE, fullH: SIDE };
	for (const [action, values] of actions) p = action.run(p, values) as Picture;
	const lines = [`LUT_3D_SIZE ${SIDE}`];
	for (let i = 0; i < p.data.length; i += 4) lines.push(`${(p.data[i] / 255).toFixed(4)} ${(p.data[i + 1] / 255).toFixed(4)} ${(p.data[i + 2] / 255).toFixed(4)}`);
	return `${lines.join('\n')}\n`;
}
