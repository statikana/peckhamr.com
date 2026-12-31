/**
 * A stack as the rig's converter takes it: each thing once, in the converter's own order. Picture: trim,
 * size, turn, flip, gray, speed, frame rate. Sound: trim, pitch, speed, clean voice, pauses, volume,
 * fades, loudness, reverse. A stack that means something else goes through the browser, and says why.
 */
import type { Step } from '../stack.ts';
import { saveOf } from './actions.ts';
import type { Flow } from './flow.ts';
import { ownFormat } from './formats.ts';
import type { Known } from './known.ts';
import type { After } from './plan.ts';

export type ForRig = { why: string } | { why: ''; kind: 'video' | 'audio'; settings: Record<string, string | number | boolean>; note: string };

class No extends Error {}
const no = (why: string): never => {
	throw new No(why);
};
const ORDER = ['clean', 'pauses', 'volume', 'fade', 'loudness', 'reverse'];
const NAMES: Record<string, string> = { clean: 'Clean voice', pauses: 'Cut out silence', volume: 'Volume', fade: 'Fade', loudness: 'Even loudness', reverse: 'Reverse', trim: 'Trim', speed: 'Speed', pitch: 'Pitch' };

export function forRig(steps: Step[], all: After[], known: Known): ForRig {
	try {
		return fit(steps.map((s, i) => ({ ...s, after: all[i + 1] })).filter((s) => s.on && !s.after.problem && s.do !== 'transcribe'), all.at(-1)!.flow, known);
	} catch (err) {
		if (err instanceof No) return { why: err.message };
		throw err;
	}
}

function fit(steps: Array<Step & { after: After }>, end: Flow, known: Known): ForRig {
	const picture = !!known.video;
	const last = steps.findLast((s) => s.do === 'encode');
	const save = last ? saveOf(last.values) : null;
	const to = save?.to ?? ownFormat(known, end.video);
	const settings: Record<string, string | number | boolean> = { media_type: picture ? 'video' : 'audio', format: to };
	const notes: string[] = [];
	if (end.still) no('It can’t take one picture out of a video');
	if (steps.filter((s) => s.do === 'encode').length > 1) no('It converts once');

	const seen: string[] = [];
	let [volume, pitch] = [0, 0];
	for (const { do: does, values: v } of steps) {
		if (['encode', 'only', 'flip', 'resize'].includes(does)) continue;
		const missing = picture && ['clean', 'pauses', 'fade', 'reverse', 'pitch', 'channels', 'eq'].includes(does);
		if (missing) no(`It can’t do “${NAMES[does] ?? (does === 'eq' ? 'Equalizer' : 'Mono or stereo')}” to a video`);
		// These count time, so they can't come first and be done last.
		if (['trim', 'speed', 'pitch'].includes(does)) {
			const before = seen.find((s) => (does === 'trim' ? s !== 'clean' && s !== 'volume' : ORDER.includes(s) && s !== 'volume') || s === 'fps');
			if (before) no(`It does “${NAMES[does]}” before “${NAMES[before] ?? 'Frame rate'}”, not after`);
			if (does === 'speed' && v.pitch === 'along') picture ? no('It keeps voices as high as they are') : (pitch += 12 * Math.log2(v.rate as number));
			if (does === 'pitch') pitch += v.by as number;
			continue;
		}
		if (ORDER.includes(does)) {
			const after = seen.find((s) => ORDER.indexOf(s) > ORDER.indexOf(does));
			if (after) no(`It does “${NAMES[does]}” before “${NAMES[after]}”, not after`);
			if (does !== 'volume' && seen.includes(does)) no(`It does “${NAMES[does]}” once`);
			seen.push(does);
		}
		if (does === 'volume') volume += v.by as number;
		else if (does === 'loudness') notes.push('How loud that is, the rig decides itself');
		else if (does === 'fade') Object.assign(settings, { fade_in: v.in, fade_out: v.out });
		else if (does === 'clean') {
			if (v.noise !== 'some') no('It can’t take more noise out than a little');
		} else if (does === 'pauses') {
			if (v.below !== -42 || v.least !== 0.5) no('It only cuts out what’s quieter than −42 dB for half a second');
		} else if (does === 'channels') settings.channels = v.to === 'mono' ? 1 : 2;
		else if (does === 'fps') {
			seen.push('fps');
			settings.fps = v.fps as number;
		} else if (does === 'gray') settings.grayscale = true;
		else if (does === 'mute') settings.mute_audio = true;
		else if (does === 'subtitles') {
			if (v.from !== 'said') no('It can only put what’s said on a video, not a file of subtitles');
			if (steps.some((s) => s.do === 'trim' || s.do === 'speed' || s.do === 'pauses')) no('It puts subtitles on before it changes the time');
			settings.burn_subtitles = true;
		} else if (does === 'rotate') {
			if ((v.angle as number) % 90) no('It only turns by quarters');
		} else if (does !== 'loudness' && does !== 'reverse') no('It can’t do all of these');
	}
	const does = (id: string) => steps.some((s) => s.do === id);
	if (volume && Math.abs(volume) > 20) no('It changes the volume by at most 20 dB');
	if (Math.abs(pitch) > 12) no('It changes the pitch by at most 12 half steps');
	if (volume) settings.gain_db = volume;
	if (pitch) settings.pitch_semitones = Math.round(pitch * 100) / 100;
	if (does('loudness')) settings.normalize_audio = true;
	if (does('clean')) settings.voice_clean = true;
	if (does('pauses')) settings.strip_silence = true;
	if (does('reverse')) settings.reverse = true;

	// Any row of trims and speeds is one part at one speed, as long as nothing is cut out of the middle. What pauses and turning it around did to it, the rig does itself.
	const time = steps.filter((s) => s.do === 'trim' || s.do === 'speed');
	if (time.length) {
		const { pieces } = time.at(-1)!.after.flow;
		if (pieces.length !== 1) no('It keeps one part, and can’t cut one out');
		const [{ from, to: until, rate }] = pieces;
		if (rate < (picture ? 0.25 : 0.5) || rate > (picture ? 4 : 2)) no(`It changes the speed from ${picture ? '¼ to 4' : '½ to 2'} times`);
		if (from) settings.trim_start = from.toFixed(3);
		if (until < known.duration - 0.001) settings.trim_end = until.toFixed(3);
		if (Math.abs(rate - 1) > 1e-6) settings.speed = Math.round(rate * 1000) / 1000;
	}

	if (picture && end.video) {
		const { turn, flip } = turned(steps);
		if (turn) settings.rotate_deg = turn;
		if (flip) settings.flip_h = true;
		if (does('resize')) {
			if (steps.some((s) => s.do === 'resize' && s.values.how === 'box' && s.values.fit === 'fill')) no('It can’t crop');
			// It makes it that size first and turns it then.
			const [w, h] = turn % 180 ? [end.h, end.w] : [end.w, end.h];
			Object.assign(settings, { width: w - (w % 2), height: h - (h % 2) });
		}
	}
	if (save) {
		if (save.most) {
			if (!picture || !end.video) no('It can’t keep a sound under a size');
			settings.target_mb = save.most / 1e6;
		} else if (end.video) settings.crf = Math.round(36 - save.quality * 0.22);
		else settings.bitrate = `${save.bitrate}k`;
		if (save.rate) settings.sample_rate = save.rate;
		if (end.video && to !== 'gif') settings.video_codec = to === 'webm' ? 'vp9' : save.codec;
	}
	return { why: '', kind: picture ? 'video' : 'audio', settings, note: notes.join('. ') };
}

/** Any row of quarter turns and flips is one turn and maybe one flip after it. */
function turned(steps: Step[]): { turn: number; flip: boolean } {
	let [turn, flip] = [0, false];
	for (const { do: does, values: v } of steps) {
		if (does === 'rotate') turn += flip ? -(v.angle as number) : (v.angle as number);
		if (does === 'flip') {
			// Upside down is a half turn and sideways.
			if (v.how === 'upside down') turn += 180;
			flip = !flip;
		}
	}
	return { turn: ((turn % 360) + 360) % 360, flip };
}
