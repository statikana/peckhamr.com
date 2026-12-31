/** One conversion of one file, without a stack: what Cosmo's Convert does. */
import { newStep, type Step } from '../stack.ts';
import { mediaById } from './actions.ts';
import { INPUT } from './carry.ts';
import { Item } from './item.svelte.ts';
import { makeHere } from './make.ts';
import { ffmpeg } from './ffmpeg.ts';
import type { MediaTo } from './formats.ts';

export async function convertOnce(file: File, to: MediaTo, { shortest = 0, bitrate = 192 }: { shortest?: number; bitrate?: number }, say?: (pct: number, what: string) => void): Promise<Blob> {
	const item = new Item(file, false);
	try {
		await item.ready;
		if (!item.known) throw new Error(item.problem);
		const steps: Step[] = [...(shortest ? [newStep(mediaById.get('resize')!, { how: 'shortest', shortest })] : []), newStep(mediaById.get('encode')!, { to, by: 'quality', bitrate })];
		return await (await makeHere(item, steps, '', { say: ({ what, done }) => say?.(done * 100, what) })).blob();
	} finally {
		item.close();
	}
}
/** One channel at 16,000 samples a second: what's listened to for words. */
export async function samplesOf(file: File): Promise<Float32Array> {
	const { out } = await ffmpeg({ args: ['-i', INPUT, '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'sound'], out: 'sound' }, { file });
	return new Float32Array(await out!.arrayBuffer());
}
