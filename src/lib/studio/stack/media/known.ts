/** What's known of a video or a sound: read from what ffmpeg says about it. */

export interface Known {
	/** The ending that goes with what's in the file, whatever it's called: 'mp4', 'mov', 'webm', 'mkv', 'mp3'… Another one can't be written. */
	container: string;
	/** Seconds. */
	duration: number;
	video: null | {
		codec: string;
		/** As it's shown: a phone writes it lying down, with a note to turn it. */
		w: number;
		h: number;
		/** The file's pixels are wider or higher than that, so they have to be made square. */
		oblong: boolean;
		/** It says to be shown turned. */
		turned: boolean;
		/** How its colors are written: HD's way or the older one. */
		matrix: 'bt709' | 'smpte170m';
		fps: number;
		/** Brighter than bright, in one of the two ways there are. */
		hdr: '' | 'PQ' | 'HLG';
		/** More than 8 bits a color. Few players take that in H.264. */
		deep: boolean;
	};
	audio: null | {
		codec: string;
		rate: number;
		channels: number;
		/** How many sound tracks there are. The first is used. */
		tracks: number;
	};
}

const CONTAINERS: Array<[RegExp, string]> = [[/\bmp4\b/, 'mp4'], [/matroska/, 'mkv'], [/\bogg\b/, 'ogg'], [/\bmp3\b/, 'mp3'], [/\bwav\b/, 'wav'], [/\bflac\b/, 'flac'], [/\bgif\b/, 'gif'], [/\baac\b/, 'aac'], [/\bavi\b/, 'avi']];

/** From the lines of `ffmpeg -i file`. Null when there's nothing in it that can be used. */
export function known(lines: string[]): Known | null {
	// Only what's said of the file itself, not of what's made of it.
	const end = lines.findIndex((l) => /^(Output #|Stream mapping)/.test(l.trim()));
	const about = (end < 0 ? lines : lines.slice(0, end)).join('\n');
	const input = /Input #0, ([\w,]+), from/.exec(about)?.[1];
	if (!input) return null;
	const [, h, m, s] = /Duration: (\d+):(\d+):([\d.]+)/.exec(about) ?? [];
	const streams = about.split(/\n(?=\s*Stream #)/).slice(1);
	const video = streams.find((l) => /: Video: /.test(l.split('\n')[0]) && !/attached pic|\(still image\)/.test(l.split('\n')[0]));
	const audio = streams.filter((l) => /: Audio: /.test(l.split('\n')[0]) && !/ 0 channels/.test(l.split('\n')[0]));
	if (!video && !audio.length) return null;

	const vline = video?.split('\n')[0] ?? '';
	const aline = audio[0]?.split('\n')[0] ?? '';
	const [vcodec, acodec] = [vline, aline].map((l) => /: (?:Video|Audio): (\w+)/.exec(l)?.[1] ?? '');
	let container = CONTAINERS.find(([is]) => is.test(input))?.[1] ?? '';
	if (container === 'mp4') container = !video ? 'm4a' : /major_brand\s*:\s*qt/.test(about) ? 'mov' : 'mp4';
	if (container === 'mkv' && /^(vp8|vp9|av1|)$/.test(vcodec) && /^(opus|vorbis|)$/.test(acodec)) container = 'webm';
	if (container === 'ogg' && acodec === 'opus') container = 'opus';

	let size: Known['video'] = null;
	if (video) {
		let [w, hh] = (/, (\d{1,5})x(\d{1,5})\b/.exec(vline) ?? [0, 0, 0]).slice(1).map(Number);
		// Pixels that aren't square are made square, by width.
		const [, sw, sh] = /SAR (\d+):(\d+)/.exec(vline) ?? [];
		if (+sw && +sh && sw !== sh) w = Math.round((w * +sw) / +sh);
		const turn = Math.abs(Number(/rotation of (-?[\d.]+) degrees/.exec(video)?.[1] ?? 0)) % 180;
		if (Math.round(turn) === 90) [w, hh] = [hh, w];
		const fps = Number(/([\d.]+) fps/.exec(vline)?.[1] ?? /([\d.]+) tbr/.exec(vline)?.[1] ?? 30);
		size = {
			codec: vcodec,
			w,
			h: hh,
			oblong: !!+sw && !!+sh && sw !== sh,
			turned: /rotation of -?(?!0\.00)[\d.]+ degrees/.test(video),
			matrix: /bt709/.test(vline) ? 'bt709' : /bt470bg|smpte170m/.test(vline) || Math.min(w, hh) < 720 ? 'smpte170m' : 'bt709',
			fps: fps > 0 && fps <= 1000 ? fps : 30,
			hdr: /smpte2084/.test(vline) ? 'PQ' : /arib-std-b67/.test(vline) ? 'HLG' : '',
			deep: /\b(yuv|gbr|gray|p0)\w*(10|12|16)(le|be)\b/.test(vline)
		};
		if (!w || !hh) return null;
	}
	const channels = /Hz, (mono|stereo|(\d+)(?:\.(\d+))?(?:\(\w+\))?|(\d+) channels)[, (]/.exec(aline);
	return {
		container,
		duration: h === undefined ? 0 : +h * 3600 + +m * 60 + +s,
		video: size,
		audio: audio.length ? { codec: acodec, rate: Number(/(\d+) Hz/.exec(aline)?.[1] ?? 48000), channels: channels ? (channels[1] === 'mono' ? 1 : channels[1] === 'stereo' ? 2 : Number(channels[4] ?? +channels[2] + +(channels[3] ?? 0))) : 2, tracks: audio.length } : null
	};
}
