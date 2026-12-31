/** Stacks through the ffmpeg that visitors get, on small made-up files: what comes out has to be what the cards said. */
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import type { Values } from '../action.ts';
import { newStep } from '../stack.ts';
import { carry, type Runner } from './carry.ts';
import { mediaById, pictureOf } from './actions.ts';
import type { Heard } from './flow.ts';
import type { Known } from './known.ts';
import { plan, walk, type PlanOptions } from './plan.ts';
import { BIN, read, type Shape } from './shape.ts';
import { readCues, toSrt } from './cues.ts';
import { Ffmpeg } from './testFfmpeg.ts';

let ff: Ffmpeg;
const about: Record<string, Known> = {};
const shapes: Record<string, Shape> = {};
before(async () => {
	ff = new Ffmpeg();
	const mp4 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac'];
	// Its picture gets lighter from left to right and its sound higher, second by second.
	await ff.run('-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=6', '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*(300+200*floor(t))*t)':s=48000:d=6", ...mp4, '-g', '50', '-shortest', 'clip.mp4');
	// Speech, as far as silence goes: on for a second, off for a second.
	await ff.run('-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*440*t)*lt(mod(t,2),1)':s=44100:d=8", 'talk.wav');
	await ff.run('-f', 'lavfi', '-i', 'testsrc2=s=321x181:r=25:d=2', '-pix_fmt', 'yuv444p', '-c:v', 'libx264', '-preset', 'ultrafast', 'silent.mkv');
	await ff.run('-i', 'clip.mp4', '-c', 'copy', '-metadata:s:v', 'rotate=90', 'phone.mov');
	await ff.run('-i', 'clip.mp4', '-i', 'clip.mp4', '-map', '0:v', '-map', '0:a', '-map', '1:a', '-c', 'copy', '-t', '1', 'two.mkv');
	await ff.run('-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=1', '-vf', 'format=yuv420p10le,setparams=color_trc=arib-std-b67:color_primaries=bt2020:colorspace=bt2020nc', '-c:v', 'ffv1', 'hdr.mkv');
	for (const name of ['clip.mp4', 'talk.wav', 'silent.mkv', 'phone.mov', 'two.mkv', 'hdr.mkv']) {
		about[name] = await ff.about(name);
		if (!about[name].audio) continue;
		shapes[name] = new Float32Array(Math.round(about[name].duration / BIN));
		read(await ff.samples(name), 8000, shapes[name], 0);
	}
});

type Do = [string, Values?];
/** The whole way, listening first where a step needs it. */
async function make(name: string, steps: Do[], options: PlanOptions = {}) {
	const known = about[name];
	const stack = steps.map(([id, values]) => newStep(mediaById.get(id)!, values));
	const heard: Heard = new Map();
	const run: Runner<Uint8Array> = async ({ args, files, out }) => {
		for (const [file, text] of files ?? []) ff.files.set(file, text);
		await ff.run(...args);
		return { lines: ff.lines, out: out ? (ff.files.get(out) as Uint8Array) : undefined };
	};
	const { plan: p, made } = await carry(run, (tight) => plan(name, stack, known, shapes[name] ?? null, heard, { ...options, tight }), heard, (made) => made.length, name);
	const out = `out.${p.to}`;
	return { p, out, all: p.all, is: await ff.about(out), size: made.length };
}
const near = (a: number, b: number, by: number, what: string) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} isn't ${b}`);
/** How high the sound is at a moment, by counting how often it goes through zero. */
async function pitch(name: string, t: number) {
	const s = (await ff.samples(name, 16000)).subarray(Math.round(t * 16000), Math.round((t + 0.2) * 16000));
	let n = 0;
	for (let i = 1; i < s.length; i++) if (s[i - 1] < 0 && s[i] >= 0) n++;
	return n / (s.length / 16000);
}

test('what’s in a file is read right', async () => {
	assert.deepEqual(about['clip.mp4'].audio, { codec: 'aac', rate: 48000, channels: 1, tracks: 1 });
	const { w, h, fps, codec } = about['clip.mp4'].video!;
	assert.deepEqual([w, h, fps, codec, about['clip.mp4'].container], [320, 180, 25, 'h264', 'mp4']);
	assert.deepEqual([about['phone.mov'].video!.w, about['phone.mov'].video!.h, about['phone.mov'].container], [180, 320, 'mov']);
	assert.equal(about['two.mkv'].audio!.tracks, 2);
	assert.deepEqual([about['hdr.mkv'].video!.hdr, about['hdr.mkv'].video!.deep, about['hdr.mkv'].audio], ['HLG', true, null]);
	assert.equal(about['talk.wav'].video, null);
});

test('length, size and frame rate come out as the cards say', async () => {
	const stacks: Array<[string, Do[]]> = [
		['clip.mp4', [['trim', { from: 1, to: 4 }], ['speed', { rate: 2 }]]],
		['clip.mp4', [['speed', { rate: 0.4 }], ['resize', { how: 'percent', percent: 50 }]]],
		['clip.mp4', [['trim', { from: 2, to: 3, keep: 'cut' }], ['fade', { in: 0.5, out: 0.5 }], ['trim', { from: 0.5, to: 4 }]]],
		['clip.mp4', [['crop', { rect: { x: 0.1, y: 0.1, w: 0.33, h: 0.51 } }], ['rotate', { angle: 90 }], ['fps', { fps: 10 }], ['reverse']]],
		['clip.mp4', [['rotate', { angle: 30, corners: 'cut' }], ['encode', { to: 'webm', quality: 40 }]]],
		['clip.mp4', [['rotate', { angle: -20, corners: 'same' }], ['resize', { how: 'box', width: 100, height: 100, fit: 'fill' }]]],
		['silent.mkv', [['flip'], ['trim', { from: 0.5, to: 1.5 }], ['encode', { to: 'mp4' }]]],
		['phone.mov', [['resize', { how: 'shortest', shortest: 90 }]]],
		['talk.wav', [['pauses', { below: -40, least: 0.5 }], ['pitch', { by: 4 }], ['speed', { rate: 1.25, pitch: 'along' }]]],
		['hdr.mkv', [['gray'], ['encode', { to: 'mov' }]]]
	];
	for (const [name, steps] of stacks) {
		const { p, is, all } = await make(name, steps);
		const what = `${name} ${JSON.stringify(steps)}`;
		assert.deepEqual(all.map((a) => a.problem).filter(Boolean), [], what);
		near(is.duration, p.duration, 0.09, `length of ${what}`);
		if (p.video) {
			assert.deepEqual([is.video!.w, is.video!.h], [p.w, p.h], what);
			near(is.video!.fps, p.fps, 0.6, `frame rate of ${what}`);
			assert.equal(is.video!.deep, false);
		}
		assert.equal(!!is.audio, !!p.audio, what);
	}
});

test('the order counts, and picture and sound stay together', async () => {
	// Two to four seconds, then twice as fast: the tones of second 2 and 3, for a second.
	const first = await make('clip.mp4', [['trim', { from: 2, to: 4 }], ['speed', { rate: 2 }]]);
	near(first.is.duration, 1, 0.08, 'trim, then speed');
	near(await pitch(first.out, 0.2), 700, 15, 'second 2');
	// Twice as fast, then two to four seconds of that: seconds 4 and 5, but it's over after three.
	const second = await make('clip.mp4', [['speed', { rate: 2 }], ['trim', { from: 2, to: 4 }]]);
	near(second.is.duration, 1, 0.08, 'speed, then trim');
	near(await pitch(second.out, 0.2), 1100, 15, 'second 4');

	const cut = await make('clip.mp4', [['volume', { by: -3 }], ['gray'], ['trim', { from: 1, to: 3, keep: 'cut' }], ['trim', { from: 1, to: 2 }], ['encode', { to: 'mov', by: 'quality', quality: 90 }]]);
	near(await pitch(cut.out, 0.3), 900, 15, 'what was second 3');
	// The same moment as in the file: the picture has the running time in it.
	const { data, w } = await ff.picture(cut.out, 0.4);
	const was = (await ff.picture('clip.mp4', 3.4)).data;
	let off = 0;
	for (let i = 0; i < data.length; i += 4) off += Math.abs(data[i] - (0.2126 * was[i] + 0.7152 * was[i + 1] + 0.0722 * was[i + 2]));
	near(off / (data.length / 4), 0, 5, `the picture ${w} wide`);
});

test('what nothing was done to is copied', async () => {
	const kinds = async (name: string, steps: Do[]) => {
		const { p, is } = await make(name, steps);
		return [p.video, p.audio, is.video?.codec ?? '', is.audio?.codec ?? ''].join(' ');
	};
	assert.equal(await kinds('clip.mp4', [['mute']]), 'copy  h264 ');
	assert.equal(await kinds('clip.mp4', [['volume', { by: 3 }]]), 'copy anew h264 aac');
	assert.equal(await kinds('clip.mp4', [['blur']]), 'anew copy h264 aac');
	assert.equal(await kinds('clip.mp4', [['only']]), ' copy  aac');
	assert.equal(await kinds('clip.mp4', [['encode', { to: 'mkv', by: 'same' }]]), 'copy copy h264 aac');
	assert.equal(await kinds('clip.mp4', [['encode', { to: 'mov', by: 'quality' }]]), 'anew anew h264 aac');

	// Whole pictures are two seconds apart here.
	const quick = await make('clip.mp4', [['trim', { from: 3, to: 5 }]]);
	assert.equal(Math.round(quick.p.early * 10), 10);
	near(quick.is.duration, 3, 0.15, 'from the whole picture before it');
	const exact = await make('clip.mp4', [['trim', { from: 3, to: 5, exact: true }]]);
	near(exact.is.duration, 2, 0.06, 'exactly');
	assert.equal(exact.p.video, 'anew');
	assert.equal((await make('clip.mp4', [['trim', { from: 0, to: 2 }]])).p.early, 0);
	assert.equal(plan('x', [], about['clip.mp4'], null, new Map()).same, true);
});

test('loudness, volume and fades', async () => {
	const loud = async (name: string) => {
		await ff.run('-i', name, '-af', 'ebur128', '-f', 'null', '-');
		return Number(/Integrated loudness:\s+I:\s+(-?[\d.]+) LUFS/.exec(ff.lines.join('\n'))![1]);
	};
	const even = await make('clip.mp4', [['volume', { by: -15 }], ['loudness', { to: -16 }], ['encode', { to: 'wav' }]]);
	near(await loud(even.out), -16, 0.6, 'loudness');
	assert.equal(even.is.audio!.rate, 48000);
	near(await loud((await make('clip.mp4', [['loudness', { to: -20 }], ['volume', { by: 6 }], ['encode', { to: 'flac' }]])).out), -14, 0.7, 'and louder after that');

	const { out, all } = await make('talk.wav', [['trim', { from: 0, to: 1 }], ['fade', { in: 0.4, out: 0.4 }]]);
	const shape = new Float32Array(100);
	read(await ff.samples(out), 8000, shape, 0);
	for (const at of [10, 20, 50, 80, 90]) near(shape[at], all.at(-1)!.flow.shape![at], 0.03, `the drawn shape at ${at}`);
});

test('pauses go, by what the card shows, from picture and sound alike', async () => {
	const { is, all } = await make('talk.wav', [['pauses', { below: -42, least: 0.5 }]]);
	near(is.duration, all.at(-1)!.flow.duration, 0.02, 'length');
	near(is.duration, 4 + 7 * 0.12, 0.2, 'four tones with a little around each');
	assert.equal(all.at(-1)!.flow.pieces.length, 4);
	assert.equal(walk(Math.random().toString(), [newStep(mediaById.get('pauses')!)], about['talk.wav'], null, new Map())[1].flow.waits, true);
});

test('it stays under a size', async () => {
	for (const [name, steps, most] of [
		['clip.mp4', [['encode', { to: 'mp4', by: 'size', most: 0.1 }]], 1e5],
		['clip.mp4', [['encode', { to: 'webm', by: 'size', most: 0.2 }]], 2e5],
		['talk.wav', [['encode', { to: 'mp3', by: 'size', most: 0.1 }]], 1e5]
	] as Array<[string, Do[], number]>) {
		const { size } = await make(name, steps, { size: 1e9 });
		assert.ok(size <= most && size > most * 0.3, `${size} for ${most}`);
	}
});

test('every format can be written', async () => {
	for (const to of ['mp4', 'webm', 'mov', 'mkv', 'gif', 'mp3', 'm4a', 'opus', 'ogg', 'wav', 'flac']) {
		const { is, size } = await make('clip.mp4', [['trim', { from: 1, to: 2, exact: true }], ['encode', { to }]]);
		assert.ok(size > 1000, to);
		assert.equal(is.container, to, to);
	}
	const { is } = await make('clip.mp4', [['still', { at: 2 }], ['resize', { how: 'percent', percent: 50 }]]);
	assert.deepEqual([is.video!.w, is.video!.h], [160, 90]);
	const joined = await make('silent.mkv', [['encode', { to: 'mp4' }]], { match: { to: 'mp4', w: 320, h: 180, fps: 25 } });
	assert.deepEqual([joined.is.video!.w, joined.is.audio!.rate, joined.is.audio!.channels], [320, 48000, 2]);
	near(joined.is.duration, 2, 0.1, 'with silence for as long');
});

/** What the cards and the stage show is made by the picture's own code, what's saved by ffmpeg. */
test('ffmpeg gives the picture that’s shown', async () => {
	const steps: Do[] = [
		['crop', { rect: { x: 0.25, y: 0.2, w: 0.5, h: 0.6 } }], ['resize', { how: 'percent', percent: 60 }], ['resize', { how: 'box', width: 120, height: 120, fit: 'fill' }],
		['rotate', { angle: 90 }], ['rotate', { angle: -90 }], ['rotate', { angle: 180 }], ['rotate', { angle: 12, corners: 'keep', under: '#ff0000' }], ['rotate', { angle: 100, corners: 'cut' }], ['rotate', { angle: -30, corners: 'same' }],
		['flip'], ['flip', { how: 'upside down' }], ['blur', { radius: 3 }], ['blur', { radius: 12 }],
		['brightness', { by: 30 }], ['brightness', { by: -40 }], ['contrast', { by: 40 }], ['contrast', { by: -30 }], ['saturation', { by: 80 }], ['saturation', { by: -60 }], ['gray'], ['sepia'], ['invert'], ['gamma', { gamma: 1.8 }], ['hue', { by: 90 }], ['warmth', { warmth: 40, tint: 20 }]
	];
	const source = await ff.picture('clip.mp4', 0);
	const { data: plain } = await ff.picture('clip.mp4', 0);
	assert.equal(new Set(steps.map(([id]) => id)).size, pictureOf.size, 'each has its line here');
	for (const [id, values] of steps) {
		const action = pictureOf.get(id)!;
		const step = newStep(action, values);
		const is = await action.run({ data: plain.slice(), w: source.w, h: source.h, fullW: source.w, fullH: source.h }, step.values);
		// As a still, so that no video format gets in between.
		const { out } = await make('clip.mp4', [[id, values], ['still', { at: 0 }]]);
		const was = await ff.picture(out);
		const what = `${id} ${JSON.stringify(values ?? {})}`;
		assert.deepEqual([was.w, was.h], [is.w, is.h], what);
		let off = 0;
		for (let i = 0; i < is.data.length; i++) {
			// See-through is black in a video.
			off += Math.abs(was.data[i] - (i % 4 === 3 ? 255 : (is.data[i] * is.data[i | 3]) / 255));
		}
		if (process.env.SHOW) console.log(what, (off / is.data.length).toFixed(2));
		near(off / is.data.length, 0, 4, `${what}, on average`);
	}
});

test('subtitles are drawn when they’re said, with a font of the site’s own', async () => {
	const srt = toSrt([{ from: 1, to: 2, text: 'Hello {there}\nŐ α ж' }]);
	assert.equal(readCues(srt)[0].text, 'Hello {there}\nŐ α ж');
	const { out } = await make('clip.mp4', [['brightness', { by: -100 }], ['subtitles', { srt, size: 'large' }], ['trim', { from: 0.5, to: 3 }]]);
	const light = async (t: number) => {
		const { data, w, h } = await ff.picture(out, t);
		const where = Array.from({ length: w * h }, (_, i) => i).filter((i) => data[i * 4] > 200);
		return where.length ? [where.length / (w * h), Math.min(...where) / w / h] : [0, 1];
	};
	assert.equal((await light(0.2))[0], 0);
	const [part, top] = await light(1);
	assert.ok(part > 0.001 && part < 0.2 && top > 0.6, `${part} of it is letters, from ${top} down`);
	assert.equal((await light(1.8))[0], 0);
});
