/**
 * From a stack to what ffmpeg is told. A plain function: the steps and what's known of the file go in, the
 * arguments come out. The steps run in their own order, and what they leave alone is copied, not written anew.
 */
import { reasonFor } from '../engine/chain.ts';
import { keysOf, type Step } from '../stack.ts';
import { mediaById, saveOf } from './actions.ts';
import { Flow, type Heard } from './flow.ts';
import { MEDIA_FORMATS, ownFormat, type MediaTo, type SaveMedia } from './formats.ts';
import type { Known } from './known.ts';
import type { Shape } from './shape.ts';

export interface After {
	flow: Flow;
	problem: string;
}
const NEEDS = { picture: 'There’s no picture here', sound: 'There’s no sound here', both: '' };

/** The last ones that were worked out. In two hours of sound each takes a while, and mostly only the last step changes. */
const kept = new Map<string, After>();
const MOST_KEPT = 24;

/** How it stands before the first step, and after each. A step that can't do its work is left out, with the reason. */
export function walk(source: string, steps: Step[], known: Known, shape: Shape | null, heard: Heard, copied = false): After[] {
	const keys = keysOf(source, steps);
	const all: After[] = [{ flow: new Flow(known, shape, heard, copied), problem: '' }];
	for (const [i, step] of steps.entries()) {
		const name = `${keys[i]} ${i} ${step.on} ${copied} ${!!shape} ${heard.size}`;
		const before = kept.get(name);
		if (before) {
			all.push(before);
			continue;
		}
		const was = all[i].flow;
		const flow = was.next(keys[i]);
		const action = mediaById.get(step.do);
		let problem = '';
		if (step.on && action && !action.quiet) {
			if (flow.still && action.group !== 'Shape' && action.group !== 'Light and color' && action.id !== 'blur' && action.id !== 'subtitles') problem = 'It’s one picture by now';
			else if ((action.on === 'picture' && !flow.video) || (action.on === 'sound' && !flow.audio)) problem = NEEDS[action.on];
			else {
				try {
					action.run(flow, step.values);
				} catch (err) {
					problem = reasonFor(err);
				}
			}
		}
		// It may have begun before it gave up.
		all.push(problem ? { flow: was.next(keys[i]), problem } : { flow, problem });
		kept.set(name, all[i + 1]);
		if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!);
	}
	return all;
}

export interface Plan {
	to: SaveMedia['to'] | 'png' | 'jpg';
	mime: string;
	args(input: string, output: string): string[];
	/** Small files it reads besides. */
	files: Map<string, string>;
	/** Letters are drawn, so it needs the font. */
	letters: boolean;
	w: number;
	h: number;
	fps: number;
	duration: number;
	/** 'copy': as it is in the file. Null: there's none. */
	video: 'copy' | 'anew' | null;
	audio: 'copy' | 'anew' | null;
	/** Seconds it begins before the trim says, since a copied picture can only begin with a whole one. */
	early: number;
	/** The file as it came will do. */
	same: boolean;
	/** At most this many bytes, or 0. */
	most: number;
	notes: string[];
	/** The stack, step by step. */
	all: After[];
	/** Something to find out first. Then it's planned again. */
	wants: Flow['wants'];
	/** It's still being read, so nobody knows how long it gets. */
	waits: boolean;
}
export interface PlanOptions {
	/** Bytes of the file. */
	size?: number;
	/** Whoever makes it begins exactly at a trim, as the rig does. */
	exact?: boolean;
	/** Only this many seconds, for a quick look. */
	quick?: number;
	/** How much of the room is used where there's a limit. Less, when it came out too big. */
	tight?: number;
	/** The same for all, to put them one after the other. */
	match?: { to: MediaTo; w: number; h: number; fps: number };
}

const kbps = (n: number) => `${Math.round(n)}k`;

export function plan(source: string, steps: Step[], known: Known, shape: Shape | null, heard: Heard, options: PlanOptions = {}): Plan {
	const first = planned(steps, walk(source, steps, known, shape, heard), known, options);
	const { seek } = first.all.at(-1)!.flow;
	if (options.exact || first.video !== 'copy' || !seek?.from) return first;
	const again = planned(steps, walk(source, steps, known, shape, heard, true), known, options);
	return { ...again, early: seek.from - again.all.at(-1)!.flow.seek!.from };
}

function planned(steps: Step[], all: After[], known: Known, { size = 0, quick = 0, tight = 1, match }: PlanOptions): Plan {
	const end = all.at(-1)!.flow;
	const flow = end.next('');
	const does = (s: Step, i: number) => s.on && !all[i + 1].problem;
	const last = steps.findLast((s, i) => s.do === 'encode' && does(s, i));
	const own = ownFormat(known, flow.video);
	// A sound that has to be written anew stays about as large as it came.
	const came = !known.video && size ? Math.min(320, Math.max(64, Math.ceil((size * 8) / 1000 / known.duration / 16) * 16)) : 192;
	const save: SaveMedia = last ? saveOf(last.values) : { to: match?.to ?? own, quality: 80, same: true, most: 0, bitrate: came, rate: 0, codec: 'h264' };
	const base = { all, files: flow.files, wants: flow.wants, waits: flow.waits, duration: flow.duration, letters: false, early: 0, same: false, most: 0 };
	const input = (name: string) => flow.input(name);

	if (flow.still) {
		const as = steps.findLast((s, i) => s.do === 'still' && does(s, i))!.values.as as 'png' | 'jpg';
		const chain = flow.ready(false);
		return {
			...base, to: as, mime: as === 'png' ? 'image/png' : 'image/jpeg', w: flow.w, h: flow.h, fps: 0, duration: 0, video: 'anew', audio: null, notes: [], letters: flow.files.size > 0,
			args: (from, to) => [...input(from), '-map', '0:V:0', ...(chain.length ? ['-vf', chain.join(',')] : []), '-frames:v', '1', '-update', '1', ...(as === 'jpg' ? ['-q:v', '2'] : []), to]
		};
	}

	// A look is for the browser, and that one doesn't play it.
	if (quick && save.to === 'mkv') save.to = 'mp4';
	const format = MEDIA_FORMATS[save.to];
	const notes: string[] = [];
	const small = !!save.most && size > save.most;
	const free = save.same || (!!save.most && !small);
	const v = known.video;
	const video = !flow.video ? null : !flow.paints && free && !match && !(flow.exact && flow.seek?.from) && (format.copies.video as string[]).includes(v!.codec) && !(v!.turned && !['mp4', 'mov'].includes(save.to)) ? 'copy' : 'anew';
	// Copied sound begins a bit early too, which only fits a picture that does.
	const audio = !flow.audio || !('audio' in format) ? null : !flow.a.length && !(video === 'anew' && flow.seek?.from) && free && !save.rate && !match && (format.copies.audio as string[]).includes(known.audio!.codec) ? 'copy' : 'anew';
	if (video === 'anew' && v!.hdr) notes.push('It’s HDR, and comes out in the colors every screen shows');
	if (known.audio && known.audio.tracks > 1 && flow.audio) notes.push(`It has ${known.audio.tracks} sound tracks. The first is used`);
	const same = !last && !match && !quick && own === known.container && !flow.paints && !flow.a.length && !flow.seek && flow.video === !!known.video && flow.audio === !!known.audio;

	const kbits = save.most ? (save.most * 8 * 0.95 * tight) / 1000 / Math.max(0.5, flow.duration) : 0;
	const forSound = !kbits ? save.bitrate : video ? Math.max(24, Math.min(128, kbits * 0.2)) : Math.max(8, Math.min(320, kbits));
	const forPicture = Math.max(30, kbits - (audio ? forSound : 0));

	let picture: string[] = [];
	const written: string[] = [];
	if (video === 'copy') written.push('-c:v', 'copy', ...(v!.codec === 'hevc' && save.to !== 'mkv' ? ['-tag:v', 'hvc1'] : []));
	else if (video) {
		if (save.to === 'gif') {
			const chosen = (id: string) => steps.some((s, i) => s.do === id && does(s, i));
			if (!chosen('fps') && flow.fps > 12) (flow.picture('fps=12'), (flow.fps = 12));
			if (!chosen('resize') && flow.w > 640) {
				const h = Math.max(1, Math.round((flow.h * 640) / flow.w));
				flow.picture(`scale=640:${h}:flags=lanczos`, 'setsar=1');
				flow.size(640, h);
				notes.push('At most 640 wide, or it gets huge. A Resize before it changes that');
			}
		}
		if (match) flow.picture(`scale=${match.w}:${match.h}:force_original_aspect_ratio=decrease:force_divisible_by=2`, `pad=${match.w}:${match.h}:-1:-1`, 'setsar=1', `fps=${match.fps}`);
		if (match) Object.assign(flow, { w: match.w, h: match.h, fps: match.fps });
		picture = flow.ready(save.to !== 'gif');
		const pixels = flow.w * flow.h;
		// The better way takes three times as long, so only what's short gets it.
		const quickly = pixels * Math.min(flow.fps, 60) * flow.duration > 1.6e9;
		if (save.to === 'webm') {
			const most = kbits ? forPicture : (pixels * flow.fps * 0.25) / 1000;
			written.push('-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '4', '-auto-alt-ref', '0', ...(kbits ? [] : ['-crf', String(Math.round(8 + (100 - save.quality) * 0.45))]), '-b:v', kbps(most), ...(kbits ? ['-maxrate', kbps(most * 1.2), '-bufsize', kbps(most * 2)] : []));
		} else if (save.to !== 'gif') {
			written.push('-c:v', 'libx264', '-preset', quickly ? 'ultrafast' : 'veryfast', ...(kbits ? ['-b:v', kbps(forPicture), '-maxrate', kbps(forPicture * 1.2), '-bufsize', kbps(forPicture * 2)] : ['-crf', String(Math.round(36 - save.quality * 0.22))]));
			if (match) written.push('-video_track_timescale', '90000');
		}
		if (kbits && forPicture < pixels * flow.fps * 0.00002) notes.push('That’s very little for this size, and it will show. A Resize before it helps');
	}
	if (audio === 'copy') written.push('-c:a', 'copy');
	else if (audio) {
		if (match) flow.sound('aresample=48000', 'aformat=channel_layouts=stereo');
		written.push('-c:a', (format as { audio: string }).audio, ...(format.lossy ? ['-b:a', kbps(forSound)] : []), ...(save.rate ? ['-ar', String(save.rate)] : []));
	}
	const silent = !!match && !audio;
	const args = (from: string, to: string) => {
		const graph: string[] = [];
		const maps: string[] = [];
		if (video === 'copy') maps.push('-map', '0:V:0');
		else if (video) {
			const parts = save.to !== 'gif' ? picture : [...picture, gif(flow)];
			graph.push(`[0:V:0]${parts.join(',')}[v]`);
			maps.push('-map', '[v]');
		}
		if (silent) maps.push('-map', '1:a:0', '-c:a', 'aac', '-b:a', '64k', '-shortest');
		else if (audio && flow.a.length) {
			graph.push(`[0:a:0]${flow.a.join(',')}[a]`);
			maps.push('-map', '[a]');
		} else if (audio) maps.push('-map', '0:a:0');
		return [
			...input(from),
			...(silent ? ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'] : []),
			...(graph.length ? ['-filter_complex', graph.join(';')] : []),
			...maps,
			...written,
			// A phone writes down where it was. The names of songs stay.
			...(known.video ? ['-map_metadata', '-1'] : []),
			...(flow.seek || flow.pieces.length > 1 || flow.pieces[0]?.rate !== 1 ? ['-map_chapters', '-1'] : []),
			...(video === 'copy' || audio === 'copy' ? ['-avoid_negative_ts', 'make_zero'] : []),
			...(video && save.to !== 'gif' ? ['-vsync', 'vfr'] : []),
			...(['mp4', 'mov', 'm4a'].includes(save.to) ? ['-movflags', '+faststart'] : []),
			...(save.to === 'gif' ? ['-loop', '0'] : []),
			...(quick ? ['-t', String(quick)] : []),
			to
		];
	};
	return { ...base, to: save.to, mime: format.mime, args, files: flow.files, letters: [...flow.files.keys()].some((f) => f.endsWith('.ass')), w: flow.w, h: flow.h, fps: flow.fps, video, audio, same, most: save.most, notes };
}

/** A GIF has 256 colors: the best for all of it, or for each picture when it's too long to look at it all first. */
function gif(flow: Flow): string {
	const each = flow.duration * flow.fps * flow.w * flow.h * 4 > 400e6;
	return `split[one][two];[one]palettegen${each ? '=stats_mode=single' : ''}[colors];[two][colors]paletteuse=dither=bayer:bayer_scale=3${each ? ':new=1' : ''}`;
}
