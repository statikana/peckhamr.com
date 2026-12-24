/** Audio edits with WebAudio, for WAV output: no 31 MB converter to download. */
import type { AudioSettings } from './settings.ts';

export const decodeAudio = async (file: File): Promise<AudioBuffer> => {
	const ctx = new AudioContext();
	try {
		return await ctx.decodeAudioData(await file.arrayBuffer());
	} finally {
		void ctx.close();
	}
};

export async function renderWav(file: File, a: AudioSettings): Promise<Blob> {
	const input = await decodeAudio(file);
	const channels = Array.from({ length: input.numberOfChannels }, (_, c) => input.getChannelData(c));
	const rate = a.sampleRate > 0 ? a.sampleRate : input.sampleRate;
	const start = Math.max(0, parseFloat(a.trimStart) || 0);
	const end = parseFloat(a.trimEnd) > start ? parseFloat(a.trimEnd) : input.duration;
	const clip = Math.max(0.1, end - start);
	const speed = Math.max(0.25, Math.min(4, a.speed * 2 ** (a.pitch / 12)));
	const length = clip / speed;

	const ctx = new OfflineAudioContext(a.channels === 1 ? 1 : input.numberOfChannels, Math.ceil(length * rate), rate);
	const source = ctx.createBufferSource();
	if (a.reverse) for (const c of channels) c.reverse();
	source.buffer = input;
	source.playbackRate.value = speed;

	let last: AudioNode = source;
	const then = (node: AudioNode) => (last = last.connect(node));
	if (a.voiceClean) {
		then(new BiquadFilterNode(ctx, { type: 'highpass', frequency: 85 }));
		then(new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 8000 }));
	}
	const { gain } = then(ctx.createGain()) as GainNode;
	const level = 10 ** (a.gainDb / 20);
	gain.setValueAtTime(level, 0);
	if (a.fadeIn > 0) {
		gain.setValueAtTime(0.001, 0);
		gain.linearRampToValueAtTime(level, Math.min(a.fadeIn, length));
	}
	if (a.fadeOut > 0 && length > a.fadeOut) {
		gain.setValueAtTime(level, length - a.fadeOut);
		gain.linearRampToValueAtTime(0.001, length);
	}
	then(ctx.destination);
	source.start(0, start, clip);

	const out = await ctx.startRendering();
	const tracks = Array.from({ length: out.numberOfChannels }, (_, c) => out.getChannelData(c));
	if (a.normalize) {
		let peak = 0;
		for (const t of tracks) for (const v of t) peak = Math.max(peak, Math.abs(v));
		if (peak > 0.001) for (const t of tracks) for (let i = 0; i < t.length; i++) t[i] *= 0.96 / peak;
	}
	return wavFile(tracks, out.sampleRate);
}

/** 16-bit PCM. */
export function wavFile(tracks: Float32Array[], rate: number): Blob {
	const frames = tracks[0].length;
	const bytes = frames * tracks.length * 2;
	const view = new DataView(new ArrayBuffer(44 + bytes));
	const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
	text(0, 'RIFF');
	view.setUint32(4, 36 + bytes, true);
	text(8, 'WAVEfmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, tracks.length, true);
	view.setUint32(24, rate, true);
	view.setUint32(28, rate * tracks.length * 2, true);
	view.setUint16(32, tracks.length * 2, true);
	view.setUint16(34, 16, true);
	text(36, 'data');
	view.setUint32(40, bytes, true);
	let at = 44;
	for (let i = 0; i < frames; i++) {
		for (const t of tracks) {
			const v = Math.max(-1, Math.min(1, t[i]));
			view.setInt16(at, v < 0 ? v * 0x8000 : v * 0x7fff, true);
			at += 2;
		}
	}
	return new Blob([view.buffer as ArrayBuffer], { type: 'audio/wav' });
}
