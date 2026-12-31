/**
 * Records a voice into the outbox, a few seconds at a time, and says so when it stops hearing.
 *
 * Safari records AAC in MP4, Chromium Opus in MP4, Firefox Opus in Ogg. (WebM comes last: a recording in
 * it has no length and can't be wound.)
 *
 * A phone takes the microphone away for a call or when it's locked, and doesn't always tell (WebKit bugs
 * 239602 and 241400). So besides its events this watches whether pieces still come, whether there's any
 * sound at all, and in the end whether what's there is as long as it took.
 */
import { keepAwake } from '../../awake';
import { clock } from '../transcript';
import { recordingName } from './names';
import { hold, newId, type Capture, type Outbox } from './outbox';

const TYPES = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm;codecs=opus'];
/** For a voice at arm's length or across a lecture hall: evened out, but without what takes a distant voice for noise and removes it. */
const MICROPHONE = { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true };
/** Speech in one channel is as good as it gets here: half a megabyte a minute. */
const BITS = 64_000;
const PIECE_MS = 3000;
/** A second tap this soon wasn't meant. */
const DOUBLE_TAP_MS = 700;
/** Below this it isn't a quiet room, but a microphone that's off. */
const NOTHING = 0.0001;

const onPhone = () => /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

function refusal(err: Error): string {
	if (!window.isSecureContext) return 'Browsers only give the microphone to pages opened over https.';
	if (err.name === 'NotAllowedError')
		return onPhone()
			? 'The microphone isn’t allowed here. In Safari, tap the page menu in the address bar, then Website Settings, and set Microphone to Allow. Then tap Talk again.'
			: 'The microphone isn’t allowed here. Click the icon left of the address, allow it, and tap Talk again.';
	if (err.name === 'NotFoundError') return 'This device has no microphone.';
	if (err.name === 'NotReadableError' || err.name === 'AbortError') return 'The microphone can’t be used right now. Another app may have it.';
	return `The microphone didn’t start (${err.message || err.name}).`;
}

export class Recorder {
	state = $state<'off' | 'starting' | 'on' | 'paused' | 'ending'>('off');
	/** By the clock, without the pauses. */
	seconds = $state(0);
	/** How loud it is, 0 to 1. */
	level = $state(0);
	/** The device says it took the microphone away. */
	muted = $state(false);
	/** It should be hearing something, and isn't. */
	deaf = $state(false);
	/** All of it so far is stored on this device. */
	stored = $state(true);
	/** Why it didn't start, or what's wrong with what was recorded. */
	problem = $state('');

	#outbox: Outbox;
	#done: () => void;
	#tapped = 0;
	#gone = false;
	#now: { pause: () => void; resume: () => void; stop: (discard: boolean) => void } | null = null;

	constructor(outbox: Outbox, done: () => void) {
		this.#outbox = outbox;
		this.#done = done;
	}

	/** The one button: starts it, and ends it. */
	tap() {
		const now = Date.now();
		if (now - this.#tapped < DOUBLE_TAP_MS || (this.state !== 'off' && this.state !== 'on' && this.state !== 'paused')) return;
		this.#tapped = now;
		if (this.state === 'off') void this.#start();
		else this.#now?.stop(false);
	}
	pause = () => this.#now?.pause();
	resume = () => this.#now?.resume();
	discard = () => this.#now?.stop(true);
	/** The page is closing: what there is stays. */
	leave() {
		this.#gone = true;
		this.#now?.stop(false);
	}

	async #start() {
		this.#gone = false;
		this.state = 'starting';
		this.problem = '';
		try {
			const stream = await navigator.mediaDevices.getUserMedia({ audio: MICROPHONE });
			if (this.#gone) {
				for (const t of stream.getTracks()) t.stop();
				this.state = 'off';
			} else this.#record(stream);
		} catch (err) {
			this.problem = refusal(err as Error);
			this.state = 'off';
		}
	}

	#record(stream: MediaStream) {
		const recorder = new MediaRecorder(stream, { mimeType: TYPES.find((t) => MediaRecorder.isTypeSupported(t)), audioBitsPerSecond: BITS });
		const mime = (recorder.mimeType || 'audio/webm').split(';')[0];
		const [track] = stream.getAudioTracks();
		const at = Date.now();
		let c: Capture = { id: newId(at), kind: 'recording', name: recordingName(at, mime), mime, at, size: 0, pieces: 0, state: 'filling' };

		let before = 0; // milliseconds, up to the last pause
		let since = at; // 0 while it isn't running
		const took = () => before + (since && Date.now() - since);
		let [came, heard] = [at, at];

		const held = hold(c.id);
		let writing = held.then(() => this.#outbox.save(c));
		recorder.ondataavailable = ({ data }) => {
			if (!data.size) return;
			came = Date.now();
			const seconds = took() / 1000;
			writing = writing
				.then(async () => {
					c = await this.#outbox.add({ ...c, seconds }, await data.arrayBuffer());
					this.stored = this.#outbox.safe(c.id);
				})
				.catch((err) => console.error('[capture] a piece is lost:', err));
		};

		const letSleep = keepAwake();
		const ear = listen(stream);
		const watch = setInterval(() => {
			const now = Date.now();
			this.seconds = Math.floor(took() / 1000);
			const loud = ear.loudness();
			this.level = loud === null ? 0 : Math.max(0, Math.min(1, (20 * Math.log10(loud || 1e-9) + 60) / 55));
			if (this.state !== 'on') came = heard = now;
			else if (loud === null || loud > NOTHING) heard = now;
			this.deaf = now - heard > 6000 || now - came > 4 * PIECE_MS;
		}, 100);

		let discarded = false;
		let over = false;
		const end = async () => {
			if (over) return;
			over = true;
			clearInterval(watch);
			document.removeEventListener('visibilitychange', look);
			for (const t of stream.getTracks()) t.stop();
			ear.close();
			letSleep();
			await writing;
			await this.#keep(c, took() / 1000, discarded).catch((err) => (this.problem = `The recording couldn’t be put away (${(err as Error).message}). It’s tried again when this page is opened next.`));
			(await held)();
			this.#now = null;
			Object.assign(this, { state: 'off', seconds: 0, level: 0, muted: false, deaf: false, stored: true });
			this.#done();
		};
		const stop = (discard: boolean) => {
			if (this.state !== 'on' && this.state !== 'paused') return;
			discarded = discard;
			before = took();
			since = 0;
			this.state = 'ending';
			if (recorder.state !== 'inactive') recorder.stop();
			// In case it never says that it has stopped.
			setTimeout(end, 3000);
		};
		recorder.onstop = () => {
			before = took();
			since = 0;
			this.state = 'ending';
			void end();
		};
		recorder.onerror = track.onended = () => stop(false);
		track.onmute = () => (this.muted = true);
		track.onunmute = () => (this.muted = false);
		const look = () => {
			if (document.visibilityState === 'hidden' && recorder.state === 'recording') recorder.requestData();
			else if (recorder.state === 'inactive') stop(false);
		};
		document.addEventListener('visibilitychange', look);

		this.#now = {
			stop,
			pause: () => {
				if (this.state !== 'on') return;
				recorder.requestData();
				recorder.pause();
				before = took();
				since = 0;
				this.state = 'paused';
			},
			resume: () => {
				if (this.state !== 'paused') return;
				recorder.resume();
				since = Date.now();
				this.state = 'on';
			}
		};
		recorder.start(PIECE_MS);
		this.muted = track.muted;
		this.state = 'on';
	}

	/** Ready to be sent, or gone if there's nothing in it. */
	async #keep(c: Capture, seconds: number, discarded: boolean) {
		const length = c.pieces && !discarded ? (await this.#outbox.recording(c)).seconds : 0;
		if (length === 0) {
			await this.#outbox.remove(c.id);
			if (!discarded) this.problem = 'Nothing was recorded.';
			return;
		}
		if (length !== null && seconds - length > Math.max(3, seconds / 20)) this.problem = `Only ${clock(length)} of ${clock(seconds)} were recorded. The microphone was taken away for the rest.`;
		await this.#outbox.save({ ...c, state: 'ready', seconds: length ?? seconds, note: this.problem || undefined });
	}
}

/** How loud the microphone is right now, or null if that can't be told. */
function listen(stream: MediaStream): { loudness: () => number | null; close: () => void } {
	try {
		const ctx = new AudioContext();
		const meter = ctx.createAnalyser();
		ctx.createMediaStreamSource(stream).connect(meter);
		const samples = new Float32Array(meter.fftSize);
		return {
			loudness: () => {
				if (ctx.state !== 'running') return void ctx.resume().catch(() => {}), null;
				meter.getFloatTimeDomainData(samples);
				return Math.sqrt(samples.reduce((sum, s) => sum + s * s, 0) / samples.length);
			},
			close: () => void ctx.close().catch(() => {})
		};
	} catch {
		return { loudness: () => null, close: () => {} };
	}
}
