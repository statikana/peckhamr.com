/** ffmpeg in this browser: one run at a time each, in a worker of its own (ffmpeg.worker.ts). */
import { loadFfmpeg } from '../../engines.ts';
import { INPUT, type Run } from './carry.ts';
import type { FromFfmpeg, Order } from './ffmpeg.worker.ts';
import { known, type Known } from './known.ts';

export interface Job {
	file: Blob;
	/** Others it needs, by name. They're next to the file, in /in. */
	more?: Array<{ name: string; data: Blob }>;
	signal?: AbortSignal;
	/** How many seconds are done. */
	at?: (seconds: number) => void;
}

let core: Promise<WebAssembly.Module> | undefined;
export const getFfmpeg = () => (core ??= loadFfmpeg().catch((err) => ((core = undefined), Promise.reject(err))));

let fonts: Promise<Map<string, Uint8Array>> | undefined;
/** Letters for subtitles: Latin, Greek and Cyrillic. */
const FONTS = import.meta.glob<string>('../../../../../node_modules/@fontsource/inter/files/inter-{latin,latin-ext,greek,cyrillic}-400-normal.woff', { query: '?url', import: 'default' });
const getFonts = () =>
	(fonts ??= Promise.all(Object.values(FONTS).map(async (url, i) => [`/fonts/${i}.woff`, new Uint8Array(await (await fetch(await url())).arrayBuffer())] as const)).then((all) => new Map(all)));
/** The same for a canvas. */
export const fontUrls = () => Promise.all(Object.values(FONTS).map((url) => url()));

/** Why it didn't work, in ffmpeg's words where it has any. */
function reason(lines: string[]): string {
	const all = lines.join('\n');
	if (/Cannot allocate|out of memory|allocation failed|OOM/i.test(all)) return 'There wasn’t enough memory for it in this browser';
	if (/RuntimeError/.test(all)) return 'The converter broke down over it. Mostly that’s a lack of memory: a smaller size or a shorter part may work';
	if (/moov atom not found|Invalid data found/i.test(all)) return 'The file is broken, or it isn’t what its name says';
	const last = lines.findLast((l) => /error|invalid|not |fail/i.test(l) && !/^Aborted|Conversion failed/.test(l));
	return `It didn’t work${last ? `: ${last.replace(/^\[[^\]]*\] /, '').trim()}` : ''}`;
}

export async function ffmpeg({ args, files, letters, out }: Run, { file, more = [], signal, at }: Job, asks = false): Promise<{ lines: string[]; out?: Blob }> {
	const [module, letterFiles] = await Promise.all([getFfmpeg(), letters ? getFonts() : null]);
	signal?.throwIfAborted();
	const worker = new Worker(new URL('./ffmpeg.worker.ts', import.meta.url), { type: 'module' });
	try {
		const done = await new Promise<Exclude<FromFfmpeg, { at: number }>>((resolve, reject) => {
			signal?.addEventListener('abort', () => reject(signal.reason));
			worker.onerror = () => reject(new Error('The converter couldn’t start'));
			worker.onmessage = ({ data }: MessageEvent<FromFfmpeg>) => ('at' in data ? at?.(data.at) : resolve(data));
			worker.postMessage({ core: module, args, inputs: [{ name: INPUT.slice(4), data: file }, ...more], files: new Map<string, string | Uint8Array>([...(files ?? []), ...(letterFiles ?? [])]), out, asks } satisfies Order);
		});
		if (done.failed) throw new Error(reason(done.lines));
		return { lines: done.lines, out: done.out && new Blob([done.out]) };
	} finally {
		worker.terminate();
	}
}

/**
 * What's in a file. What a browser recorded doesn't say how long it is, and nothing can jump around in it:
 * then it's put into a new one that does, without changing the sound itself.
 */
export async function lookInto(file: File): Promise<{ file: File; known: Known }> {
	const ask = async (file: File) => known((await ffmpeg({ args: ['-i', INPUT] }, { file }, true)).lines);
	const it = await ask(file);
	if (!it) throw new Error('There’s no video or sound in it that can be opened');
	if (it.duration) return { file, known: it };
	const name = `out.${it.container || 'mkv'}`;
	const { out } = await ffmpeg({ args: ['-i', INPUT, '-map', '0:V?', '-map', '0:a?', '-c', 'copy', name], out: name }, { file });
	const whole = new File([out!], file.name, { type: file.type });
	const again = await ask(whole);
	if (!again?.duration) throw new Error('It doesn’t say how long it is, and that couldn’t be found out');
	return { file: whole, known: again };
}
