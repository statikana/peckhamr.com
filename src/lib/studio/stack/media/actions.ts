/**
 * What can be done to a video or a sound, in the order it's shown in. Those that pictures have too are the
 * same actions with the same controls; how ffmpeg does them is in `PICTURES`. The others are here.
 */
import { CannotDo, choice, number, own, yes, type Action, type Kinds, type PictureAction, type Values, type ValuesOf } from '../action.ts';
import { blur } from '../actions/blur.ts';
import { crop } from '../actions/crop.ts';
import { flip } from '../actions/flip.ts';
import { brightness, contrast, gamma, gray, hue, invert, saturation, sepia, warmth } from '../actions/light.ts';
import { resize } from '../actions/resize.ts';
import { layout, parts, rotate } from '../actions/rotate.ts';
import { cropRectToPixels } from '../../crop.ts';
import { readCues, toAss, type Size } from './cues.ts';
import type { Flow } from './flow.ts';
import { MEDIA_FORMATS, type MediaTo, type SaveMedia } from './formats.ts';
import { withoutPauses } from './shape.ts';
import { clock } from './time.ts';

export interface MediaAction<V = any> extends Action<V> {
	/** What it works on. Without it in the file, the card says so. */
	on: 'picture' | 'sound' | 'both';
	/** It leaves the file as it is. */
	quiet?: true;
	/** Why it can't be heard or seen while the source plays, only in what's made. */
	later?: string;
	run(f: Flow, v: V): void;
}
type Told<K extends Kinds> = Omit<MediaAction<ValuesOf<K>>, 'values'> & { values: K };
const action = <K extends Kinds>(a: Told<K>): MediaAction => a as unknown as MediaAction;

const at = (raw: unknown) => (typeof raw === 'number' && Number.isFinite(raw) ? Math.min(360_000, Math.max(0, Math.round(raw * 1000) / 1000)) : 0);
const signed = (v: number, unit: string) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}${unit}`;

const trim = action({
	id: 'trim', name: 'Trim', group: 'Time', on: 'both',
	icon: 'M9 8.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM9 15.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM8.5 10.2 21 17.5M8.5 13.8 21 6.5',
	words: 'cut shorten start end clip split remove part middle piece length',
	values: {
		from: own(0, at),
		/** 0: to the end. */
		to: own(0, at),
		keep: choice('That part', 'keep', { keep: 'Keep it', cut: 'Cut it out' }),
		exact: own(false, (raw) => raw === true)
	},
	says: (v) => `${v.keep === 'cut' ? 'Cut out' : 'Trim to'} ${clock(v.from)} – ${v.to ? clock(v.to) : 'the end'}`,
	run(f, v) {
		const all = f.duration;
		const [from, to] = [Math.min(v.from, all), v.to ? Math.min(v.to, all) : all];
		if (v.exact) f.exact = true;
		if (to - from < 0.01) {
			if (v.keep === 'keep') throw new CannotDo(v.from >= all ? `It ends before that, at ${clock(all)}` : 'That would leave nothing');
			return;
		}
		f.keep(v.keep === 'keep' ? [[from, to]] : [[0, from] as [number, number], [to, all] as [number, number]].filter(([a, b]) => b - a > 0.01));
	}
});
const speed = action({
	id: 'speed', name: 'Speed', group: 'Time', on: 'both',
	icon: 'M4.5 18a9 9 0 1 1 15 0M12 13l4-4.5M12 13h.01',
	words: 'faster slower slow motion time lapse tempo quick',
	values: {
		rate: number('Times as fast', 1.5, { min: 0.25, max: 4, step: 0.05, places: 2, usual: [[0.5, '½'], [0.75, '¾'], [1.25, '1¼'], [1.5, '1½'], [2, '2'], [4, '4']] }),
		pitch: choice('Voices', 'keep', { keep: 'Stay as high', along: 'Get higher or lower' })
	},
	says: (v) => `${v.rate} times as fast`,
	run: (f, v) => v.rate !== 1 && f.faster(v.rate, v.pitch === 'along')
});
const reverse = action({
	id: 'reverse', name: 'Reverse', group: 'Time', on: 'both', later: 'It plays forwards until it’s made',
	icon: 'M11 7 4.5 12l6.5 5zM19.5 7 13 12l6.5 5z',
	words: 'backwards rewind back to front',
	values: {},
	says: () => 'Reverse',
	run: (f) => f.backwards()
});
const pauses = action({
	id: 'pauses', name: 'Cut out silence', group: 'Time', on: 'sound',
	icon: 'M3 12h2M6.5 8v8M10 5v14M15 11.9h.01M19 11.9h.01',
	words: 'pauses quiet gaps strip remove shorten lecture dead air jump cut',
	values: {
		below: number('Quieter than', -42, { min: -70, max: -15, unit: ' dB', usual: [-50, -42, -35, -30] }),
		least: number('For at least', 0.5, { min: 0.1, max: 10, step: 0.1, places: 1, unit: ' s', usual: [0.3, 0.5, 1, 2] })
	},
	says: (v) => `Cut out silence over ${v.least} s`,
	run(f, v) {
		if (!f.shape) {
			f.waits = true;
			return;
		}
		const { duration } = f;
		const left = withoutPauses(f.shape, 10 ** (v.below / 20), v.least, duration);
		if (!left.length) throw new CannotDo('All of it is quieter than that');
		f.keep(left);
		f.note = left.length > 1 || f.duration < duration - 0.02 ? `${clock(duration - f.duration)} less` : 'No pauses like that in it';
	}
});
const rate = action({
	id: 'fps', name: 'Frame rate', group: 'Time', on: 'picture', later: 'It shows once it’s made',
	icon: 'M4 5h16v14H4zM8 5v14M16 5v14M4 9.7h4M4 14.3h4M16 9.7h4M16 14.3h4',
	words: 'fps frames per second smooth smaller choppy',
	values: { fps: number('Frames a second', 30, { min: 1, max: 120, usual: [10, 15, 24, 30, 60] }) },
	says: (v) => `${v.fps} frames a second`,
	run(f, v) {
		f.timed();
		if (v.fps > f.fps + 0.5) f.note = 'More than it has: some are shown twice';
		f.picture(`fps=${v.fps}`);
		f.fps = v.fps;
	}
});
const still = action({
	id: 'still', name: 'One picture of it', group: 'Time', on: 'picture',
	icon: 'M4 7.5h3.5L9 5h6l1.5 2.5H20v11H4zM15.5 13a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0z',
	words: 'frame still photo screenshot thumbnail grab moment png jpg image',
	values: { at: own(0, at), as: choice('Save it as', 'png', { png: 'PNG', jpg: 'JPEG' }) },
	says: (v) => `The picture at ${clock(v.at, 2)}`,
	run(f, v) {
		const last = Math.max(0, f.duration - 1 / f.fps);
		const from = Math.min(v.at, last);
		f.keep([[from, f.duration]]);
		f.audio = false;
		f.still = true;
	}
});

const volume = action({
	id: 'volume', name: 'Volume', group: 'Sound', on: 'sound',
	icon: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11',
	words: 'louder quieter gain db amplify boost',
	values: { by: number('Louder by', 6, { min: -40, max: 40, places: 1, unit: ' dB', usual: [-6, -3, 3, 6, 12].map((n): [number, string] => [n, signed(n, '')]) }) },
	says: (v) => `Volume ${signed(v.by, ' dB')}`,
	run(f, v) {
		const k = 10 ** (v.by / 20);
		if (k > 1 && f.shape?.some((s) => s * k > 1.02)) f.note = 'The loudest parts are too loud now and get distorted. Even loudness doesn’t do that';
		f.sound(`volume=${v.by}dB`);
		f.louder(() => k);
	}
});
const loudness = action({
	id: 'loudness', name: 'Even loudness', group: 'Sound', on: 'sound', later: 'You hear it once it’s made',
	icon: 'M4 12h2l2-5 3 10 3-13 3 11 1.5-3H20',
	words: 'normalize loudnorm level lufs too quiet same volume standard',
	values: { to: number('Loudness', -14, { min: -36, max: -8, unit: ' LUFS', usual: [[-16, 'Speech'], [-14, 'Music'], [-23, 'TV']] }) },
	says: (v) => `Even loudness, ${`${v.to}`.replace('-', '−')} LUFS`,
	run(f, v) {
		const heard = f.loudness(v.to);
		if (!heard) return;
		const was = Number(heard.input_i);
		f.note = Number.isFinite(was) ? `It was ${`${Math.round(was)}`.replace('-', '−')} LUFS` : 'There’s nothing to hear in it';
		if (Number.isFinite(was)) f.louder(() => 10 ** ((v.to - was) / 20));
	}
});
const fade = action({
	id: 'fade', name: 'Fade in and out', group: 'Sound', on: 'both',
	icon: 'M3.5 18 9 7h6l5.5 11z',
	words: 'fades beginning end black softly',
	values: {
		in: number('At the start', 1, { min: 0, max: 60, step: 0.5, places: 1, unit: ' s', usual: [0, 0.5, 1, 3] }),
		out: number('At the end', 1, { min: 0, max: 60, step: 0.5, places: 1, unit: ' s', usual: [0, 0.5, 1, 3] }),
		picture: yes('The picture too, from and to black', true)
	},
	says: (v) => (v.in && v.out ? `Fade in ${v.in} s, out ${v.out} s` : v.in ? `Fade in ${v.in} s` : v.out ? `Fade out ${v.out} s` : 'No fades'),
	run(f, v) {
		if (v.in || v.out) f.fade(v, v.picture);
	}
});
const pitch = action({
	id: 'pitch', name: 'Pitch', group: 'Sound', on: 'sound', later: 'You hear it once it’s made',
	icon: 'M9 18V6l10-2v11M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM19 15a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
	words: 'key higher lower transpose semitones voice tune',
	values: { by: number('Half steps', 2, { min: -12, max: 12, places: 1, usual: [-12, -5, -2, 2, 5, 12].map((n): [number, string] => [n, signed(n, '')]) }) },
	says: (v) => `Pitch ${signed(v.by, '')}`,
	run(f, v) {
		if (v.by) f.shift(2 ** (v.by / 12));
	}
});
const clean = action({
	id: 'clean', name: 'Clean voice', group: 'Sound', on: 'sound', later: 'The noise only goes once it’s made',
	icon: 'M12 3.5a2.8 2.8 0 0 1 2.8 2.8v5a2.8 2.8 0 0 1-5.6 0v-5A2.8 2.8 0 0 1 12 3.5zM6 11a6 6 0 0 0 12 0M12 17v3.5',
	words: 'noise hum hiss denoise rumble background speech lecture clearer voice bandpass',
	values: { noise: choice('Noise', 'some', { some: 'A little less', much: 'Much less' }) },
	says: (v) => `Clean voice${v.noise === 'much' ? ', much less noise' : ''}`,
	run(f, v) {
		// Below a voice there's only rumble, above it hiss, and the power line hums at 60 Hz and its double.
		f.band({ type: 'highpass', hz: 85 }, { type: 'peaking', hz: 120, db: -18, q: 12 }, { type: 'lowpass', hz: 8000 });
		f.sound(`afftdn=nr=${v.noise === 'much' ? 24 : 10}:nf=-45:tn=1`);
	}
});
const BANDS = {
	voice: [{ type: 'lowshelf', hz: 180, db: -4 }, { type: 'peaking', hz: 3000, db: 4, q: 0.9 }],
	bass: [{ type: 'lowshelf', hz: 120, db: 6 }],
	bright: [{ type: 'highshelf', hz: 5000, db: 5 }]
} as const;
const equalizer = action({
	id: 'eq', name: 'Equalizer', group: 'Sound', on: 'sound',
	icon: 'M6 4v9M6 17v3M12 4v3M12 11v9M18 4v11M18 19v1M4 15h4M10 9h4M16 17h4',
	words: 'eq bass treble tone voice clearer muffled brighter boom',
	values: { how: choice('What for', 'voice', { voice: 'Clearer voice', bass: 'More bass', bright: 'Brighter' }) },
	says: (v) => ({ voice: 'Clearer voice', bass: 'More bass', bright: 'Brighter' })[v.how],
	run: (f, v) => f.band(...BANDS[v.how])
});
const channels = action({
	id: 'channels', name: 'Mono or stereo', group: 'Sound', on: 'sound', later: 'You hear it once it’s made',
	icon: 'M14.5 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0zM19.5 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0z',
	words: 'channels one side left right both ears surround downmix',
	values: { to: choice('To', 'mono', { mono: 'Mono', stereo: 'Stereo' }) },
	says: (v) => (v.to === 'mono' ? 'Mono' : 'Stereo'),
	run(f, v) {
		const to = v.to === 'mono' ? 1 : 2;
		if (f.channels === to) f.note = 'It’s that already';
		else if (to === 2 && f.channels === 1) f.note = 'Both sides get the same';
		f.sound(`aformat=channel_layouts=${v.to}`);
		f.channels = to;
	}
});
const mute = action({
	id: 'mute', name: 'No sound', group: 'Sound', on: 'sound',
	icon: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9.5l5 5M20.5 9.5l-5 5',
	words: 'mute silent remove audio strip',
	values: {},
	says: () => 'No sound',
	run(f) {
		if (!f.video) throw new CannotDo('That would leave nothing');
		f.audio = false;
		f.louder(() => 0);
	}
});
const only = action({
	id: 'only', name: 'Only the sound', group: 'Sound', on: 'sound',
	icon: 'M4 12v-1a8 8 0 0 1 16 0v1M4 12.5h3v6H5.5A1.5 1.5 0 0 1 4 17zM20 12.5h-3v6h1.5A1.5 1.5 0 0 0 20 17z',
	words: 'extract audio podcast music from video no picture',
	values: {},
	says: () => 'Only the sound',
	run(f) {
		if (!f.video) f.note = 'There’s no picture in it';
		f.video = false;
	}
});

const transcribe = action({
	id: 'transcribe', name: 'Write down what’s said', group: 'Save as', on: 'sound', quiet: true,
	icon: 'M4 6h16M4 10h10M4 14h16M4 18h8',
	words: 'transcribe transcript whisper text words speech srt vtt captions',
	values: {},
	says: () => 'Write down what’s said',
	run: () => {}
});
const subtitles = action({
	id: 'subtitles', name: 'Subtitles', group: 'Draw', on: 'picture',
	icon: 'M3.5 5h17v14h-17zM7 15h5M14.5 15H17M7 11.5h2.5M12 11.5h5',
	words: 'captions srt vtt burn in text words translate',
	values: {
		srt: own('', (raw) => (typeof raw === 'string' ? raw.slice(0, 400_000) : '')),
		from: own<'file' | 'said'>('file', (raw) => (raw === 'said' ? 'said' : 'file')),
		size: choice('Letters', 'medium', { small: 'Small', medium: 'Medium', large: 'Large' }),
		top: yes('At the top', false)
	},
	says: (v) => (v.from === 'said' ? 'Subtitles of what’s said' : 'Subtitles'),
	run(f, v) {
		const cues = readCues(v.srt);
		if (!cues.length) throw new CannotDo(v.srt ? 'There are no subtitles in that' : 'Choose a file, or have it listen first');
		f.timed();
		f.full();
		const name = `subtitles${f.files.size}.ass`;
		f.files.set(name, toAss(cues, f.w, f.h, v.size as Size, v.top));
		f.picture(`ass=${name}:fontsdir=/fonts`);
		const late = cues.filter((c) => c.from >= f.duration).length;
		f.note = late ? `${late} of ${cues.length} come after the end` : `${cues.length} lines`;
	}
});

const kb = (mb: number) => (mb < 1 ? `${mb * 1000} KB` : `${mb} MB`);
const isPicture = (v: { to: MediaTo }) => MEDIA_FORMATS[v.to].picture;
const coded = (v: { to: MediaTo }) => isPicture(v) && v.to !== 'gif';
const limited = (v: { to: MediaTo }) => MEDIA_FORMATS[v.to].lossy;
export const encode = action({
	id: 'encode', name: 'Convert', group: 'Save as', on: 'both',
	icon: 'M7 4 3.5 7.5 7 11M3.5 7.5H20M17 13l3.5 3.5L17 20M20.5 16.5H4',
	words: 'format save as export compress smaller file size quality mp4 webm mov mkv gif mp3 m4a opus ogg wav flac megabytes limit bitrate discord email',
	values: {
		to: choice('Format', 'mp4', Object.fromEntries(Object.entries(MEDIA_FORMATS).map(([to, f]) => [to, f.name])) as Record<MediaTo, string>),
		by: choice('Set', 'quality', { same: 'Nothing: keep it as good', quality: 'The quality', size: 'The size' }, { when: (v) => v.to !== 'gif' && (isPicture(v) || limited(v)) }),
		quality: number('Quality', 60, { min: 1, max: 100, step: 5, usual: [[35, 'Small'], [60, 'Good'], [80, 'High'], [95, 'Highest']], when: (v) => coded(v) && v.by === 'quality' }),
		most: number('At most', 25, { min: 0.1, max: 2000, step: 1, places: 1, unit: ' MB', usual: [8, 10, 25, 50, 100], when: (v) => limited(v) && v.by === 'size' }),
		bitrate: number('Sound, kilobits a second', 192, { min: 24, max: 320, step: 16, usual: [64, 96, 128, 192, 256, 320], when: (v) => limited(v) && v.by === 'quality' }),
		rate: choice('Samples a second', 'same', { same: 'As it is', '48000': '48,000', '44100': '44,100', '22050': '22,050', '16000': '16,000' }, { when: (v) => !isPicture(v) }),
		/** Its control is only there when the rig is. */
		codec: own<SaveMedia['codec']>('h264', (raw) => (raw === 'h265' || raw === 'vp9' ? raw : 'h264'))
	},
	says: (v) => `Convert to ${MEDIA_FORMATS[v.to].name}${limited(v) && v.by === 'size' ? `, at most ${kb(v.most)}` : coded(v) && v.by === 'quality' ? `, quality ${v.quality}` : ''}`,
	run(f, v) {
		if (!f.video && isPicture(v)) throw new CannotDo(`There’s no picture for a ${MEDIA_FORMATS[v.to].name}`);
		if (!isPicture(v)) {
			if (!f.audio) throw new CannotDo(`There’s no sound for a ${MEDIA_FORMATS[v.to].name}`);
			f.video = false;
		}
		if (v.to === 'gif') f.audio = false;
	}
});
export const saveOf = (v: Values): SaveMedia => ({ to: v.to as MediaTo, quality: v.by === 'quality' ? (v.quality as number) : 80, same: v.by === 'same', most: v.by === 'size' ? (v.most as number) * 1e6 : 0, bitrate: v.bitrate as number, rate: v.rate === 'same' ? 0 : Number(v.rate), codec: v.codec as SaveMedia['codec'] });

// ---------------------------------------------------------------- those that pictures have too
/** A color for ffmpeg. See-through doesn't exist in a video. */
const paint = (c: string) => (c === 'none' ? 'black' : `0x${c.slice(1)}`);
const color = (a: PictureAction): [PictureAction, MediaAction['run']] => [a, (f, v) => f.color(a, v)];
const PICTURES: Array<[PictureAction, MediaAction['run']]> = [
	[crop, (f, v) => {
		const box = cropRectToPixels(v.rect, f.w, f.h);
		f.picture(`crop=${box.w}:${box.h}:${box.x}:${box.y}`);
		f.size(box.w, box.h);
	}],
	[resize, (f, v) => {
		const [w, h] = resize.size!(v, f.w, f.h);
		if (w * h > 36e6) throw new CannotDo(`${w} × ${h} is more than a video can be`);
		if (w === f.w && h === f.h) return void (f.note = 'It has that size already');
		if (v.how === 'box' && v.fit === 'fill') {
			const k = Math.min(f.w / w, f.h / h);
			f.picture(`crop=${Math.max(1, Math.round(w * k))}:${Math.max(1, Math.round(h * k))}`);
		}
		f.picture(`scale=${w}:${h}:flags=lanczos`, 'setsar=1');
		f.size(w, h);
	}],
	[rotate, (f, v) => {
		const { quarters, rest, swap } = parts(v.angle);
		const turn = ((quarters % 360) + 360) % 360;
		const to = layout(v.angle, v.corners, f.w, f.h);
		if (turn) f.picture(...{ 90: ['transpose=1'], 180: ['hflip', 'vflip'], 270: ['transpose=2'] }[turn as 90 | 180 | 270]);
		if (rest) {
			const [w, h] = swap ? [f.h, f.w] : [f.w, f.h];
			// With half the colors, slanted edges would get fringes.
			f.full();
			f.picture(...(to.zoom < 1 ? [`scale=${Math.round(w * to.zoom)}:${Math.round(h * to.zoom)}`, 'setsar=1'] : []), `rotate=${rest.toFixed(6)}:ow=${to.w}:oh=${to.h}:c=${paint(v.under)}`);
		}
		f.size(to.w, to.h);
	}],
	[flip, (f, v) => f.picture(v.how === 'sideways' ? 'hflip' : 'vflip')],
	...[brightness, contrast, saturation, warmth, hue, gamma, gray, sepia, invert].map(color),
	[blur, (f, v) => {
		f.full();
		f.picture(`gblur=sigma=${v.radius}:steps=3`);
	}]
];
const shared = new Map(PICTURES.map(([a, run]): [string, MediaAction] => [a.id, { ...a, on: 'picture', run } as MediaAction]));

export const MEDIA_ACTIONS: MediaAction[] = [trim, speed, pauses, reverse, rate, still, volume, loudness, clean, equalizer, fade, pitch, channels, mute, only, ...shared.values(), subtitles, transcribe, encode];
export const mediaById = new Map(MEDIA_ACTIONS.map((a) => [a.id, a]));
/** The ones of pictures, as they are there: for showing them on a frame. */
export const pictureOf = new Map(PICTURES.map(([a]) => [a.id, a]));
