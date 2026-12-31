/** Studio's video and sound conversions in this browser. (The same on the rig: rigConvert.ts.) */
import { AUDIO_ONLY_FORMATS, buildAudioFfmpegArgs, buildVideoFfmpegArgs, runBrowserFfmpeg, runBrowserWhisperTranscribe, type ProgressCallback } from './browserEngine.ts';
import { renderWav } from './renderAudio.ts';
import type { AudioSettings, VideoSettings } from './settings.ts';

export type Kind = 'photo' | 'video' | 'audio';

/** One finished file. */
export interface Made {
	id: string;
	from: string;
	name: string;
	kind: Kind;
	bytesBefore: number;
	bytes: number;
	/** "900x600", "3 pages (PDF)" */
	size?: string;
	url: string;
	text?: string;
	srt?: string;
	vtt?: string;
	seconds?: number;
	by: string;
}

export const isPdf = (f: File) => f.type.toLowerCase() === 'application/pdf' || /\.pdf$/i.test(f.name);
export const stem = (name: string) => name.replace(/\.[^./]+$/, '');

const made = (started: number, file: Pick<File, 'name' | 'size'>, blob: Blob, rest: Pick<Made, 'name' | 'kind' | 'by'> & Partial<Made>): Made => ({
	id: crypto.randomUUID(),
	from: file.name,
	bytesBefore: file.size,
	bytes: blob.size,
	url: URL.createObjectURL(blob),
	seconds: Number(((performance.now() - started) / 1000).toFixed(2)),
	...rest
});

/** Words of a recording. Nothing for silence. */
async function words(file: File, say: ProgressCallback) {
	const { transcript, srt, vtt } = await runBrowserWhisperTranscribe(file, say);
	return { text: transcript || undefined, srt: srt || undefined, vtt: vtt || undefined };
}

export async function convertVideo(file: File, v: VideoSettings, durationSec: number | undefined, say: ProgressCallback): Promise<Made> {
	const started = performance.now();
	const { blob, outputName } = await runBrowserFfmpeg(
		file,
		v.format,
		(input, output) =>
			buildVideoFfmpegArgs(input, output, { ...v, videoCodec: v.codec, customW: 0, customH: 0, durationSec }),
		say
	);
	return made(started, file, blob, {
		name: outputName,
		kind: AUDIO_ONLY_FORMATS.has(v.format) ? 'audio' : 'video',
		...(v.transcribe ? await words(file, say) : {}),
		by: v.transcribe ? 'browser (ffmpeg.wasm + whisper)' : 'browser (ffmpeg.wasm)'
	});
}

export async function convertAudio(file: File, a: AudioSettings, durationSec: number | undefined, say: ProgressCallback): Promise<Made> {
	const started = performance.now();
	let out: { blob: Blob; name: string; by: string };
	if (a.format === 'wav' && !a.stripSilence) {
		say(20, 'rendering wav');
		out = { blob: await renderWav(file, a), name: `${stem(file.name)}_conv.wav`, by: 'browser (webaudio)' };
	} else {
		const { blob, outputName } = await runBrowserFfmpeg(file, a.format, (input, output) => buildAudioFfmpegArgs(input, output, { ...a, pitchSemitones: a.pitch, durationSec }), say);
		out = { blob, name: outputName, by: 'browser (ffmpeg.wasm)' };
	}
	return made(started, file, out.blob, {
		name: out.name,
		kind: 'audio',
		...(a.transcribe ? await words(file, say) : {}),
		by: a.transcribe ? `${out.by} + whisper` : out.by
	});
}
