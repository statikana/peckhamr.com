/** Makes the finished file, here or on the rig, and says how it's going. */
import { cancelOnRig, convertOnRig } from '../../rigConvert.ts';
import type { Step } from '../stack.ts';
import { carry, findOut, INPUT, type Run, type Runner } from './carry.ts';
import { readCues, type Cue } from './cues.ts';
import { ffmpeg } from './ffmpeg.ts';
import { MEDIA_FORMATS, type MediaTo } from './formats.ts';
import type { Item } from './item.svelte.ts';
import { plan, type Plan, type PlanOptions } from './plan.ts';
import type { ForRig } from './rig.ts';

export interface Made {
	/** What it was made by: another stack has another one. */
	key: string;
	to: Plan['to'];
	size: number;
	/** For playing it, and where it's saved from. */
	url: string;
	blob(): Promise<Blob>;
	w: number;
	h: number;
	duration: number;
	/** It's the file that came. */
	same: boolean;
	by: 'here' | 'rig';
	/** Seconds it took. */
	took: number;
	notes: string[];
}
export interface Going {
	what: string;
	/** 0 to 1. */
	done: number;
	/** Seconds that are left, once that can be told. */
	left: number;
}
export type Say = (going: Going) => void;

/** From when it began and how far it is, how long it still takes. */
export function pace(say: Say): (what: string, done: number) => void {
	let [began, was] = [performance.now(), ''];
	return (what, done) => {
		if (what !== was) [began, was] = [performance.now(), what];
		const gone = (performance.now() - began) / 1000;
		say({ what, done, left: done > 0.03 && gone > 1.5 ? (gone / done) * (1 - done) : 0 });
	};
}
/** ffmpeg as `carry` wants it, on this file. */
export function runner(item: Item, signal: AbortSignal | undefined, say?: (what: string, done: number) => void): Runner<Blob> {
	return (run: Run) => ffmpeg(run, { file: item.file, signal, at: (s) => say?.(run.out ? 'Making it' : 'Listening first', Math.min(1, s / Math.max(0.1, run.seconds ?? 1))) });
}

/** The page isn't put to sleep over it. */
async function awake<T>(work: Promise<T>): Promise<T> {
	const lock = await navigator.wakeLock?.request('screen').catch(() => null);
	return work.finally(() => void lock?.release());
}

export async function makeHere(item: Item, steps: Step[], key: string, { signal, say, ...options }: PlanOptions & { signal?: AbortSignal; say?: Say } = {}): Promise<Made> {
	const began = performance.now();
	const { file, known, shape, heard } = item;
	const tell = say && pace(say);
	const planned = (tight = 1) => plan(item.id, steps, known!, shape, heard, { size: file.size, tight, ...options });
	if (planned().same) return { key, to: planned().to, size: file.size, url: item.url, blob: async () => file, ...sizeOf(planned()), same: true, by: 'here', took: 0, notes: [] };
	tell?.('Getting the converter ready', 0);
	const run = runner(item, signal, tell);
	const { plan: p, made } = await awake(carry(({ ...it }) => run({ ...it, seconds: options.quick ? Math.min(options.quick, it.seconds ?? 0) : it.seconds }), planned, heard, (b) => b.size));
	item.news++;
	const notes = [...p.notes, ...(p.most && made.size > p.most ? ['It didn’t get any smaller than that'] : []), ...(p.early > 0.05 ? [`It begins ${p.early.toFixed(1)} s before the trim, at a whole picture`] : [])];
	const blob = new Blob([made], { type: p.mime });
	return { key, to: p.to, size: blob.size, url: URL.createObjectURL(blob), blob: async () => blob, ...sizeOf(p), duration: options.quick ? Math.min(options.quick, p.duration) : p.duration, same: false, by: 'here', took: (performance.now() - began) / 1000, notes };
}
const sizeOf = (p: Plan) => ({ w: p.video ? p.w : 0, h: p.video ? p.h : 0, duration: p.duration });

/** What the rig takes from a browser at once. More has to come from Cosmo. */
export const RIG_MOST = 100e6;
export async function onRig(item: Item, sent: Extract<ForRig, { why: '' }>, cosmoId: string, signal: AbortSignal, say: Say) {
	let id = '';
	const stop = () => void (id && cancelOnRig(id));
	signal.addEventListener('abort', stop);
	const tell = pace(say);
	try {
		return await Promise.race([
			convertOnRig({ file: item.file, kind: sent.kind, settings: sent.settings, cosmoId, say: (n, what) => tell(what ? what[0].toUpperCase() + what.slice(1) : 'On the rig', n / 100), onid: (it) => ((id = it), signal.aborted && stop()) }),
			new Promise<never>((_, no) => signal.addEventListener('abort', () => no(signal.reason)))
		]);
	} finally {
		signal.removeEventListener('abort', stop);
	}
}
export async function makeOnRig(item: Item, sent: Extract<ForRig, { why: '' }>, p: Plan, key: string, cosmoId: string, signal: AbortSignal, say: Say): Promise<Made> {
	const it = await onRig(item, sent, cosmoId, signal, say);
	return { key, to: p.to, size: it.bytes, url: it.url, blob: async () => new Blob([await (await fetch(it.url)).blob()], { type: MEDIA_FORMATS[p.to as MediaTo].mime }), ...sizeOf(p), same: false, by: 'rig', took: it.seconds ?? 0, notes: sent.note ? [sent.note] : [] };
}

export interface Words {
	text: string;
	cues: Cue[];
}
/** What's said after these steps, heard in this browser. */
export async function hearHere(item: Item, steps: Step[], signal: AbortSignal, say: Say): Promise<Words> {
	const tell = pace(say);
	tell('Getting the sound out', 0);
	const flow = () => plan(item.id, steps, item.known!, item.shape, item.heard);
	const run = runner(item, signal, tell);
	const { all, duration } = await findOut(run, flow, item.heard);
	const { flow: now } = all.at(-1)!;
	if (!now.audio) throw new Error('There’s no sound here');
	const { out } = await run({ args: [...now.input(INPUT), '-map', '0:a:0', ...(now.a.length ? ['-af', now.a.join(',')] : []), '-ac', '1', '-ar', '16000', '-f', 'f32le', 'sound'], out: 'sound', seconds: duration });
	const { hear } = await import('../../browserEngine.ts');
	const heard = await hear(new Float32Array(await out!.arrayBuffer()), (n, what) => tell(what[0].toUpperCase() + what.slice(1), n / 100));
	signal.throwIfAborted();
	return heard;
}
/** The rig hears the file as it came. When it's said here follows from the steps. */
export async function hearOnRig(item: Item, cosmoId: string, signal: AbortSignal, say: Say): Promise<Words> {
	const kind = item.known!.video ? 'video' : 'audio';
	const it = await onRig(item, { why: '', kind, settings: { media_type: kind, format: 'mp3', transcribe: true }, note: '' }, cosmoId, signal, say);
	return { text: it.text ?? '', cues: readCues(it.srt || it.vtt || '') };
}

/** One after the other as one file. Each is made the same size and kind first, then they only have to be put together. */
export async function joined(parts: Blob[], to: MediaTo, signal: AbortSignal): Promise<Blob> {
	const list = parts.map((_, i) => `file '/in/part${i}.${to}'`).join('\n');
	const out = `joined.${to}`;
	const { out: made } = await ffmpeg(
		{ args: ['-f', 'concat', '-safe', '0', '-i', 'list.txt', '-map', '0', '-c', 'copy', ...(['mp4', 'mov', 'm4a'].includes(to) ? ['-movflags', '+faststart'] : []), out], files: new Map([['list.txt', list]]), out },
		{ file: new Blob([]), more: parts.map((data, i) => ({ name: `part${i}.${to}`, data })), signal }
	);
	return new Blob([made!], { type: MEDIA_FORMATS[to].mime });
}
