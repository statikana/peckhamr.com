/**
 * Plays a file the way a stack changes it, as far as a browser can do that at once: its cuts, speeds and
 * volume, and simple filters. What's shown of the picture is drawn by whoever listens to `onframe`.
 */
import type { Band } from './flow.ts';
import { BIN, type Shape } from './shape.ts';
import { inFile, lengthOf, whenIs, type Piece } from './time.ts';

export interface Show {
	url: string;
	pieces: Piece[];
	gain: Shape | null;
	bands: Band[];
	/** Voices get higher when it's faster. */
	along: boolean;
	silent: boolean;
	/** There's a picture in it. A browser that only knows its sound plays that without a word. */
	picture: boolean;
	/** What an open Trim leaves. It's played, not the rest. */
	range?: { from: number; to: number; keep: boolean };
}

export class Player {
	readonly el: HTMLVideoElement;
	playing = $state(false);
	/** Seconds since the start of what's shown, cuts and speeds counted. */
	time = $state(0);
	duration = $state(0);
	/** Whether this browser can play it at all. Null until that's known. */
	can = $state<boolean | null>(null);
	/** Called whenever there's another frame to be seen. */
	onframe = () => {};
	#show: Show | null = null;
	#piece = 0;
	#frame = 0;
	#was = 0;
	#sound: { ctx: AudioContext; from: MediaElementAudioSourceNode; gain: GainNode; bands: string } | null = null;

	constructor() {
		this.el = Object.assign(document.createElement('video'), { playsInline: true, preload: 'auto', disableRemotePlayback: true });
		this.el.addEventListener('loadeddata', () => ((this.can = !this.#show?.picture || this.el.videoWidth > 0), this.#seek(), this.onframe()));
		this.el.addEventListener('seeked', () => this.onframe());
		this.el.addEventListener('error', () => this.el.src && (this.can = false));
		// The end of the file, or a call that came in.
		this.el.addEventListener('pause', () => this.playing && !this.#backwards && !this.#jumping && (this.el.ended ? this.#step() : this.pause()));
	}
	get #backwards() {
		const p = this.#show?.pieces[this.#piece];
		return !!p && p.to < p.from;
	}
	#jumping = false;
	/** The moment of the file that's there. */
	get at() {
		return this.#show ? inFile(this.#show.pieces, this.time).at : 0;
	}

	/** Another file, or the same with other cuts: the moment that's there stays where it can. */
	show(next: Show) {
		const last = this.#show;
		const { at } = this;
		this.#show = next;
		this.duration = lengthOf(next.pieces);
		if (last?.url !== next.url) {
			this.can = null;
			// The finished file begins where the one it's made from was.
			this.time = Math.min(this.time, this.duration);
			this.el.src = next.url;
			if (this.playing) void this.el.play().catch(() => this.pause());
		} else if (last && JSON.stringify(last.pieces) !== JSON.stringify(next.pieces)) {
			this.time = Math.min(this.duration, whenIs(next.pieces, at, at + 0.01)[0]?.[0] ?? this.time);
			this.#seek();
		}
		this.#tune();
	}

	async play() {
		if (!this.#show || this.can === false) return;
		const { range } = this.#show;
		const end = range?.keep ? range.to : this.duration;
		const start = range?.keep ? range.from : 0;
		if (this.time >= end - 0.05 || this.time < start) this.time = start;
		this.playing = true;
		this.#seek();
		this.#tune();
		try {
			await this.#sound?.ctx.resume();
			if (!this.#backwards) await this.el.play();
		} catch {
			return this.pause();
		}
		this.#was = performance.now();
		cancelAnimationFrame(this.#frame);
		this.#frame = requestAnimationFrame(this.#tick);
	}
	pause() {
		this.playing = false;
		cancelAnimationFrame(this.#frame);
		this.el.pause();
		this.onframe();
	}
	toggle = () => (this.playing ? this.pause() : void this.play());
	seek(time: number) {
		this.time = Math.max(0, Math.min(this.duration, time));
		this.#seek();
	}

	#seek() {
		if (!this.#show || this.el.readyState < 1) return;
		const { at, piece } = inFile(this.#show.pieces, this.time);
		this.#piece = piece;
		// The very end has no picture.
		const to = Math.max(0, Math.min(at, (this.el.duration || at) - 0.02));
		if (Math.abs(this.el.currentTime - to) > 0.001) this.el.currentTime = to;
		else this.onframe();
		this.#speed();
	}
	#speed() {
		const p = this.#show!.pieces[this.#piece];
		if (!p) return;
		const rate = Math.min(16, Math.max(0.0625, p.rate));
		if (this.el.playbackRate !== rate) this.el.playbackRate = rate;
		this.el.preservesPitch = !this.#show!.along;
	}

	#tick = () => {
		if (!this.playing || !this.#show) return;
		this.#frame = requestAnimationFrame(this.#tick);
		const now = performance.now();
		const gone = (now - this.#was) / 1000;
		this.#was = now;
		const p = this.#show.pieces[this.#piece];
		if (!p) return;
		const before = lengthOf(this.#show.pieces.slice(0, this.#piece));
		if (this.#backwards) {
			// Browsers only play forwards, so it's shown picture by picture, without sound.
			this.time = Math.min(this.duration, this.time + gone);
			const { at, piece } = inFile(this.#show.pieces, this.time);
			if (piece !== this.#piece) return this.#step();
			if (!this.el.seeking) this.el.currentTime = at;
		} else {
			if (!this.el.seeking) this.time = before + Math.max(0, Math.min(p.to - p.from, this.el.currentTime - p.from)) / p.rate;
			if (this.el.currentTime >= p.to - 0.012 && !this.el.seeking) return this.#step();
			this.onframe();
		}
		if (this.time >= this.duration - 0.001) return this.#step();
		const { range } = this.#show;
		if (range?.keep && this.time >= range.to) (this.pause(), this.seek(range.from));
		if (range && !range.keep && this.time >= range.from && this.time < range.to) this.seek(range.to);
		this.#loud();
	};
	/** On to the next piece, or it's over. */
	#step() {
		if (this.#piece >= this.#show!.pieces.length - 1) {
			this.time = this.duration;
			return this.pause();
		}
		this.#piece++;
		this.#jumping = true;
		this.time = lengthOf(this.#show!.pieces.slice(0, this.#piece));
		this.#seek();
		if (this.#backwards) this.el.pause();
		else void this.el.play().catch(() => this.pause());
		this.#jumping = false;
	}

	/** Sound only takes the long way when something is done to it: once it does, there's no way back. */
	#tune() {
		const show = this.#show!;
		this.el.muted = show.silent;
		this.#speed();
		const plain = !show.bands.length && (!show.gain || show.gain.every((g) => g === 1));
		if (!this.#sound) {
			if (plain || !this.playing) return;
			const ctx = new AudioContext();
			this.#sound = { ctx, from: ctx.createMediaElementSource(this.el), gain: ctx.createGain(), bands: 'none' };
		}
		const { ctx, from, gain } = this.#sound;
		const bands = JSON.stringify(show.bands);
		if (bands !== this.#sound.bands) {
			from.disconnect();
			gain.disconnect();
			let last: AudioNode = from;
			for (const { type, hz, db = 0, q = 0.707 } of show.bands) {
				// Of a low or high pass Q is said in dB here.
				const Q = type.endsWith('pass') ? 20 * Math.log10(q) : q;
				last = last.connect(new BiquadFilterNode(ctx, { type, frequency: hz, gain: db, Q }));
			}
			last.connect(gain).connect(ctx.destination);
			this.#sound.bands = bands;
		}
		this.#loud();
	}
	#loud() {
		if (!this.#sound) return;
		const { gain } = this.#show!;
		const value = gain?.[Math.min(gain.length - 1, Math.floor(this.time / BIN))] ?? 1;
		this.#sound.gain.gain.setTargetAtTime(value, this.#sound.ctx.currentTime, 0.015);
	}

	close() {
		this.pause();
		this.onframe = () => {};
		this.el.removeAttribute('src');
		this.el.load();
		void this.#sound?.ctx.close();
	}
}
