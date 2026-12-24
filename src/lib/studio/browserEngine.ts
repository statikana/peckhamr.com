/**
 * browserEngine.ts — 100% client-side media processing engine for Studio (/studio).
 *
 * Covers:
 * - Pure binary encoders (BMP, TIFF, ICO) + Canvas Unsharp Mask & Document Scan enhancer
 * - Lazy-loaded single-threaded ffmpeg.wasm (works without COOP/COEP / SharedArrayBuffer)
 * - Lazy-loaded Tesseract.js browser OCR
 * - Lazy-loaded Transformers.js Whisper (WebGPU / WASM) transcription with SRT & VTT output
 * - Pure WebAudio onset + autocorrelation Guitar-to-Tab transcriber
 */

export type ProgressCallback = (pct: number, label: string) => void;

export interface VideoFfmpegOptions {
	format: string;
	videoCodec: string;
	resolution: string;
	customW: number;
	customH: number;
	fps: number;
	crf: number;
	targetMb: number;
	rotateDeg: number;
	flipH: boolean;
	flipV: boolean;
	grayscale: boolean;
	trimStart: string;
	trimEnd: string;
	speed: number;
	mute: boolean;
	normalize: boolean;
	gainDb: number;
	durationSec?: number;
}

export interface AudioFfmpegOptions {
	format: string;
	bitrate: string;
	sampleRate: number;
	channels: number;
	trimStart: string;
	trimEnd: string;
	speed: number;
	pitchSemitones: number;
	gainDb: number;
	fadeIn: number;
	fadeOut: number;
	normalize: boolean;
	stripSilence: boolean;
	voiceClean: boolean;
	reverse: boolean;
	durationSec?: number;
}

export interface TimedChunk {
	startSec: number;
	endSec: number;
	text: string;
}

export interface GuitarOnsetNote {
	timeSec: number;
	midi: number;
}

const VIDEO_HEIGHT_MAP: Record<string, number> = {
	'2160p': 2160,
	'1440p': 1440,
	'1080p': 1080,
	'720p': 720,
	'480p': 480,
	'360p': 360
};

export const AUDIO_ONLY_FORMATS = new Set(['mp3', 'wav', 'm4a', 'flac', 'ogg', 'opus']);

export function parseTimeToSeconds(raw: string): number | null {
	const s = String(raw || '').trim();
	if (!s) return null;
	if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
	const parts = s.split(':').map((p) => Number(p));
	if (parts.some((n) => Number.isNaN(n) || n < 0)) return null;
	if (parts.length === 2) return parts[0] * 60 + parts[1];
	if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
	return null;
}

/**
 * Chain FFmpeg atempo filters so arbitrary ratios in [0.25, 4.0] stay within FFmpeg's [0.5, 2.0] per-filter range.
 */
export function buildAtempoChain(speed: number): string[] {
	const filters: string[] = [];
	let rem = Math.max(0.25, Math.min(4.0, Number(speed) || 1.0));
	while (rem > 2.0001) {
		filters.push('atempo=2.0');
		rem /= 2.0;
	}
	while (rem < 0.4999) {
		filters.push('atempo=0.5');
		rem *= 2.0;
	}
	if (Math.abs(rem - 1.0) > 0.005) {
		const fmt = Number(rem.toFixed(4));
		filters.push(`atempo=${Number.isInteger(fmt) ? `${fmt}.0` : fmt}`);
	}
	return filters;
}

function getAudioCodecArgs(format: string, bitrate = '192k'): string[] {
	switch (format) {
		case 'mp3':
			return ['-c:a', 'libmp3lame', '-b:a', bitrate];
		case 'wav':
			return ['-c:a', 'pcm_s16le'];
		case 'flac':
			return ['-c:a', 'flac'];
		case 'm4a':
			return ['-c:a', 'aac', '-b:a', bitrate];
		case 'ogg':
			return ['-c:a', 'libvorbis', '-b:a', bitrate];
		case 'opus':
			return ['-c:a', 'libopus', '-b:a', bitrate];
		default:
			return ['-c:a', 'aac', '-b:a', bitrate];
	}
}

export function buildVideoFfmpegArgs(
	inputFile: string,
	outputFile: string,
	opts: VideoFfmpegOptions
): string[] {
	const args: string[] = ['-y'];
	const startSec = parseTimeToSeconds(opts.trimStart);
	const endSec = parseTimeToSeconds(opts.trimEnd);
	if (startSec !== null && startSec > 0) {
		args.push('-ss', startSec.toFixed(3));
	}
	args.push('-i', inputFile);
	if (endSec !== null && (startSec === null || endSec > startSec)) {
		const dur = startSec !== null ? endSec - startSec : endSec;
		args.push('-t', Math.max(0.05, dur).toFixed(3));
	}

	const fmt = (opts.format || 'mp4').toLowerCase();
	const isAudioExtract = AUDIO_ONLY_FORMATS.has(fmt);

	const aFilters: string[] = [];
	if (Math.abs((opts.speed || 1) - 1) > 0.01) {
		aFilters.push(...buildAtempoChain(opts.speed));
	}
	if (opts.gainDb && Math.abs(opts.gainDb) > 0.1) {
		aFilters.push(`volume=${opts.gainDb}dB`);
	}
	if (opts.normalize) {
		aFilters.push('loudnorm');
	}

	if (isAudioExtract) {
		args.push('-vn');
		if (aFilters.length > 0) args.push('-af', aFilters.join(','));
		args.push(...getAudioCodecArgs(fmt, '192k'));
		args.push(outputFile);
		return args;
	}

	const vFilters: string[] = [];
	if (opts.customW > 0 && opts.customH > 0) {
		const w = Math.max(2, Math.floor(opts.customW / 2) * 2);
		const h = Math.max(2, Math.floor(opts.customH / 2) * 2);
		vFilters.push(`scale=${w}:${h}`);
	} else if (opts.resolution && opts.resolution in VIDEO_HEIGHT_MAP) {
		const targetH = VIDEO_HEIGHT_MAP[opts.resolution];
		vFilters.push(`scale=-2:min(ih\\,${targetH})`);
	}

	const rot = (((opts.rotateDeg || 0) % 360) + 360) % 360;
	if (rot === 90) vFilters.push('transpose=1');
	else if (rot === 180) vFilters.push('transpose=1,transpose=1');
	else if (rot === 270) vFilters.push('transpose=2');

	if (opts.flipH) vFilters.push('hflip');
	if (opts.flipV) vFilters.push('vflip');
	if (opts.grayscale) vFilters.push('format=gray');

	if (Math.abs((opts.speed || 1) - 1) > 0.01) {
		const ptsFactor = (1 / Math.max(0.25, Math.min(4.0, opts.speed))).toFixed(4);
		vFilters.push(`setpts=${ptsFactor}*PTS`);
	}

	if (fmt === 'gif') {
		const gifFps = opts.fps > 0 ? opts.fps : 12;
		const gifScale = vFilters.some((f) => f.startsWith('scale=')) ? '' : 'scale=min(iw\\,640):-2:flags=lanczos,';
		const chain = [
			...vFilters,
			`${gifScale}fps=${gifFps},split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`
		]
			.filter(Boolean)
			.join(',');
		args.push('-vf', chain, '-an', '-loop', '0', outputFile);
		return args;
	}

	if (opts.fps > 0) {
		vFilters.push(`fps=${opts.fps}`);
	}
	if (vFilters.length > 0) {
		args.push('-vf', vFilters.join(','));
	}

	// Video codec & bitrate/CRF
	const crf = Math.max(14, Math.min(40, Number(opts.crf) || 23));
	if (fmt === 'webm' || opts.videoCodec === 'vp9') {
		args.push('-c:v', 'libvpx', '-crf', String(crf), '-b:v', '0', '-deadline', 'realtime', '-cpu-used', '5');
	} else {
		// Use libx264 ultrafast in browser WASM so encoding finishes quickly in single-threaded WebAssembly
		args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-crf', String(crf));
	}

	if (opts.targetMb > 0) {
		const clipDur = Math.max(
			1,
			((endSec ?? opts.durationSec ?? 30) - (startSec ?? 0)) / Math.max(0.25, opts.speed || 1)
		);
		const totalKbps = Math.floor((opts.targetMb * 8192 * 0.92) / clipDur);
		const audioKbps = opts.mute ? 0 : 128;
		const videoKbps = Math.max(120, totalKbps - audioKbps);
		args.push('-b:v', `${videoKbps}k`, '-maxrate', `${Math.round(videoKbps * 1.2)}k`, '-bufsize', `${videoKbps * 2}k`);
	}

	if (opts.mute) {
		args.push('-an');
	} else {
		if (aFilters.length > 0) args.push('-af', aFilters.join(','));
		if (fmt === 'webm') {
			args.push('-c:a', 'libvorbis', '-b:a', '128k');
		} else {
			args.push('-c:a', 'aac', '-b:a', '128k');
		}
	}

	if (fmt === 'mp4' || fmt === 'mov') {
		args.push('-movflags', '+faststart');
	}

	args.push(outputFile);
	return args;
}

export function buildAudioFfmpegArgs(
	inputFile: string,
	outputFile: string,
	opts: AudioFfmpegOptions
): string[] {
	const args: string[] = ['-y'];
	const startSec = parseTimeToSeconds(opts.trimStart);
	const endSec = parseTimeToSeconds(opts.trimEnd);
	if (startSec !== null && startSec > 0) {
		args.push('-ss', startSec.toFixed(3));
	}
	args.push('-i', inputFile);
	if (endSec !== null && (startSec === null || endSec > startSec)) {
		const dur = startSec !== null ? endSec - startSec : endSec;
		args.push('-t', Math.max(0.05, dur).toFixed(3));
	}

	args.push('-vn');

	const filters: string[] = [];
	const baseSr = opts.sampleRate > 0 ? opts.sampleRate : 44100;

	if (opts.pitchSemitones && Math.abs(opts.pitchSemitones) > 0) {
		const factor = Math.pow(2, opts.pitchSemitones / 12);
		const shiftedSr = Math.max(8000, Math.round(baseSr * factor));
		filters.push(`asetrate=${shiftedSr}`, `aresample=${baseSr}`);
		filters.push(...buildAtempoChain(1 / factor));
	}

	if (Math.abs((opts.speed || 1) - 1) > 0.01) {
		filters.push(...buildAtempoChain(opts.speed));
	}

	if (opts.voiceClean) {
		filters.push('highpass=f=85', 'lowpass=f=8000');
	}

	if (opts.stripSilence) {
		filters.push('silenceremove=stop_periods=-1:stop_duration=0.45:stop_threshold=-42dB');
	}

	if (opts.gainDb && Math.abs(opts.gainDb) > 0.1) {
		filters.push(`volume=${opts.gainDb}dB`);
	}

	if (opts.fadeIn > 0) {
		filters.push(`afade=t=in:st=0:d=${opts.fadeIn}`);
	}
	if (opts.fadeOut > 0 && opts.durationSec && opts.durationSec > opts.fadeOut) {
		const clipDur =
			((endSec ?? opts.durationSec) - (startSec ?? 0)) / Math.max(0.25, opts.speed || 1);
		const st = Math.max(0, clipDur - opts.fadeOut);
		filters.push(`afade=t=out:st=${st.toFixed(2)}:d=${opts.fadeOut}`);
	}

	if (opts.normalize) {
		filters.push('loudnorm');
	}

	if (opts.reverse) {
		filters.push('areverse');
	}

	if (filters.length > 0) {
		args.push('-af', filters.join(','));
	}
	if (opts.sampleRate > 0) {
		args.push('-ar', String(opts.sampleRate));
	}
	if (opts.channels > 0) {
		args.push('-ac', String(opts.channels));
	}

	const fmt = (opts.format || 'mp3').toLowerCase();
	args.push(...getAudioCodecArgs(fmt, opts.bitrate || '192k'));
	args.push(outputFile);
	return args;
}

// --- Pure Binary Image Encoders (BMP, TIFF, ICO) + Canvas Image Filters ---

export function encodeBmp24(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
	const rowStride = Math.ceil((width * 3) / 4) * 4;
	const pixelArraySize = rowStride * height;
	const fileSize = 54 + pixelArraySize;
	const buf = new ArrayBuffer(fileSize);
	const view = new DataView(buf);
	const out = new Uint8Array(buf);

	// BITMAPFILEHEADER
	view.setUint8(0, 0x42); // 'B'
	view.setUint8(1, 0x4d); // 'M'
	view.setUint32(2, fileSize, true);
	view.setUint32(10, 54, true);

	// BITMAPINFOHEADER
	view.setUint32(14, 40, true);
	view.setInt32(18, width, true);
	view.setInt32(22, height, true); // bottom-up
	view.setUint16(26, 1, true);
	view.setUint16(28, 24, true);
	view.setUint32(34, pixelArraySize, true);

	for (let y = 0; y < height; y++) {
		const srcRow = (height - 1 - y) * width * 4;
		let dst = 54 + y * rowStride;
		for (let x = 0; x < width; x++) {
			const s = srcRow + x * 4;
			out[dst++] = rgba[s + 2]; // B
			out[dst++] = rgba[s + 1]; // G
			out[dst++] = rgba[s]; // R
		}
	}
	return out;
}

export function encodeTiffRgb(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
	const pixelBytes = width * height * 3;
	const headerSize = 8;
	const numEntries = 10;
	const ifdOffset = headerSize;
	const ifdSize = 2 + numEntries * 12 + 4;
	const bpsOffset = ifdOffset + ifdSize; // 6 bytes for [8, 8, 8]
	const stripOffset = bpsOffset + 6;
	const totalSize = stripOffset + pixelBytes;

	const buf = new ArrayBuffer(totalSize);
	const view = new DataView(buf);
	const out = new Uint8Array(buf);

	// Little-endian TIFF header
	view.setUint8(0, 0x49); // 'I'
	view.setUint8(1, 0x49); // 'I'
	view.setUint16(2, 42, true);
	view.setUint32(4, ifdOffset, true);

	let off = ifdOffset;
	view.setUint16(off, numEntries, true);
	off += 2;

	const writeEntry = (tag: number, type: number, count: number, value: number) => {
		view.setUint16(off, tag, true);
		view.setUint16(off + 2, type, true);
		view.setUint32(off + 4, count, true);
		if (type === 3 && count === 1) {
			view.setUint16(off + 8, value, true);
		} else {
			view.setUint32(off + 8, value, true);
		}
		off += 12;
	};

	writeEntry(256, 4, 1, width); // ImageWidth
	writeEntry(257, 4, 1, height); // ImageLength
	writeEntry(258, 3, 3, bpsOffset); // BitsPerSample -> [8, 8, 8]
	writeEntry(259, 3, 1, 1); // Compression = None
	writeEntry(262, 3, 1, 2); // Photometric = RGB
	writeEntry(273, 4, 1, stripOffset); // StripOffsets
	writeEntry(277, 3, 1, 3); // SamplesPerPixel = 3
	writeEntry(278, 4, 1, height); // RowsPerStrip
	writeEntry(279, 4, 1, pixelBytes); // StripByteCounts
	writeEntry(284, 3, 1, 1); // PlanarConfiguration = Chunky
	view.setUint32(off, 0, true); // Next IFD = 0

	// BitsPerSample values
	view.setUint16(bpsOffset, 8, true);
	view.setUint16(bpsOffset + 2, 8, true);
	view.setUint16(bpsOffset + 4, 8, true);

	let dst = stripOffset;
	for (let i = 0; i < rgba.length; i += 4) {
		out[dst++] = rgba[i];
		out[dst++] = rgba[i + 1];
		out[dst++] = rgba[i + 2];
	}
	return out;
}

export function wrapPngAsIco(pngBytes: Uint8Array, width: number, height: number): Uint8Array {
	const headerLen = 6 + 16;
	const out = new Uint8Array(headerLen + pngBytes.byteLength);
	const view = new DataView(out.buffer);
	// ICONDIR
	view.setUint16(0, 0, true); // reserved
	view.setUint16(2, 1, true); // type = 1 (ICO)
	view.setUint16(4, 1, true); // count = 1
	// ICONDIRENTRY
	view.setUint8(6, width >= 256 ? 0 : width);
	view.setUint8(7, height >= 256 ? 0 : height);
	view.setUint8(8, 0); // palette
	view.setUint8(9, 0); // reserved
	view.setUint16(10, 1, true); // color planes
	view.setUint16(12, 32, true); // bpp
	view.setUint32(14, pngBytes.byteLength, true);
	view.setUint32(18, headerLen, true);
	out.set(pngBytes, headerLen);
	return out;
}

export function applyUnsharpMaskToCanvas(canvas: HTMLCanvasElement, sharpness: number): void {
	if (Math.abs(sharpness - 1.0) < 0.05) return;
	const ctx = canvas.getContext('2d');
	if (!ctx) return;
	const w = canvas.width;
	const h = canvas.height;
	if (w < 3 || h < 3 || w * h > 16_000_000) return;

	const img = ctx.getImageData(0, 0, w, h);
	const src = new Uint8ClampedArray(img.data);
	const dst = img.data;
	const amount = Math.max(-0.8, Math.min(2.0, sharpness - 1.0));

	for (let y = 1; y < h - 1; y++) {
		for (let x = 1; x < w - 1; x++) {
			const idx = (y * w + x) * 4;
			for (let c = 0; c < 3; c++) {
				const center = src[idx + c];
				const blur =
					(src[idx - 4 + c] +
						src[idx + 4 + c] +
						src[idx - w * 4 + c] +
						src[idx + w * 4 + c] +
						center * 2) /
					6;
				dst[idx + c] = Math.max(0, Math.min(255, Math.round(center + amount * (center - blur))));
			}
		}
	}
	ctx.putImageData(img, 0, 0);
}

/**
 * Local-illumination adaptive document/whiteboard scan enhancer in Canvas (CLAHE-like cleanup).
 */
export function applyDocScanToCanvas(canvas: HTMLCanvasElement): void {
	const ctx = canvas.getContext('2d');
	if (!ctx) return;
	const w = canvas.width;
	const h = canvas.height;
	if (w < 8 || h < 8) return;

	// Estimate smooth paper background via downscale/upscale blur
	const bgScale = Math.max(16, Math.min(128, Math.round(Math.min(w, h) / 24)));
	const small = document.createElement('canvas');
	small.width = Math.max(4, Math.round(w / bgScale));
	small.height = Math.max(4, Math.round(h / bgScale));
	const sctx = small.getContext('2d')!;
	sctx.drawImage(canvas, 0, 0, small.width, small.height);

	const bgCanvas = document.createElement('canvas');
	bgCanvas.width = w;
	bgCanvas.height = h;
	const bctx = bgCanvas.getContext('2d')!;
	bctx.imageSmoothingEnabled = true;
	bctx.drawImage(small, 0, 0, w, h);

	const fg = ctx.getImageData(0, 0, w, h);
	const bg = bctx.getImageData(0, 0, w, h).data;
	const d = fg.data;

	for (let i = 0; i < d.length; i += 4) {
		const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
		const bgLum = Math.max(40, 0.299 * bg[i] + 0.587 * bg[i + 1] + 0.114 * bg[i + 2]);
		// Illumination-normalized reflectance + crisp S-curve ink boost
		const ratio = (lum / bgLum) * 245;
		const boosted = ratio > 215 ? 255 : Math.max(0, Math.min(255, (ratio - 140) * 1.9 + 140));
		d[i] = d[i + 1] = d[i + 2] = Math.round(boosted);
	}
	ctx.putImageData(fg, 0, 0);
}

// --- Lazy-Loaded Single-Threaded ffmpeg.wasm ---

const FFMPEG_ESM_BASE = 'https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/dist/esm';
const FFMPEG_CORE_BASE = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm';

let _ffmpegInstance: any = null;
let _ffmpegLoadingPromise: Promise<any> | null = null;

async function fetchAsBlobUrl(url: string, mimeType: string, transform?: (txt: string) => string): Promise<string> {
	const resp = await fetch(url);
	if (!resp.ok) throw new Error(`Failed to fetch ${url} (${resp.status})`);
	if (transform) {
		const txt = await resp.text();
		return URL.createObjectURL(new Blob([transform(txt)], { type: mimeType }));
	}
	const buf = await resp.arrayBuffer();
	return URL.createObjectURL(new Blob([buf], { type: mimeType }));
}

export async function getBrowserFfmpeg(onProgress?: ProgressCallback): Promise<any> {
	if (_ffmpegInstance?.loaded) return _ffmpegInstance;
	if (_ffmpegLoadingPromise) return _ffmpegLoadingPromise;

	_ffmpegLoadingPromise = (async () => {
		onProgress?.(5, 'loading ffmpeg.wasm runtime...');
		const mod: any = await import(/* @vite-ignore */ `${FFMPEG_ESM_BASE}/index.js`);
		const ffmpeg = new mod.FFmpeg();

		onProgress?.(20, 'fetching ffmpeg worker & wasm core (~31 MB cached once)...');
		const [classWorkerURL, coreURL, wasmURL] = await Promise.all([
			fetchAsBlobUrl(`${FFMPEG_ESM_BASE}/worker.js`, 'text/javascript', (txt) =>
				txt
					.replaceAll('from "./', `from "${FFMPEG_ESM_BASE}/`)
					.replaceAll("from './", `from '${FFMPEG_ESM_BASE}/`)
			),
			fetchAsBlobUrl(`${FFMPEG_CORE_BASE}/ffmpeg-core.js`, 'text/javascript'),
			fetchAsBlobUrl(`${FFMPEG_CORE_BASE}/ffmpeg-core.wasm`, 'application/wasm')
		]);

		onProgress?.(85, 'initializing ffmpeg.wasm...');
		await ffmpeg.load({ classWorkerURL, coreURL, wasmURL });
		_ffmpegInstance = ffmpeg;
		onProgress?.(100, 'ffmpeg.wasm ready');
		return ffmpeg;
	})();

	try {
		return await _ffmpegLoadingPromise;
	} catch (err) {
		_ffmpegLoadingPromise = null;
		throw err;
	}
}

export function mimeForMediaFormat(fmt: string): string {
	const map: Record<string, string> = {
		mp4: 'video/mp4',
		webm: 'video/webm',
		mkv: 'video/x-matroska',
		mov: 'video/quicktime',
		gif: 'image/gif',
		mp3: 'audio/mpeg',
		wav: 'audio/wav',
		flac: 'audio/flac',
		m4a: 'audio/mp4',
		ogg: 'audio/ogg',
		opus: 'audio/opus'
	};
	return map[fmt.toLowerCase()] || 'application/octet-stream';
}

export async function runBrowserFfmpeg(
	file: File,
	outputExt: string,
	buildArgs: (inName: string, outName: string) => string[],
	onProgress?: ProgressCallback
): Promise<{ blob: Blob; outputName: string }> {
	const ffmpeg = await getBrowserFfmpeg(onProgress);
	const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
	const inExt = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '');
	const inName = `in_${uid}.${inExt || 'bin'}`;
	const cleanOutExt = outputExt.toLowerCase().replace(/[^a-z0-9]/g, '');
	const outName = `out_${uid}.${cleanOutExt}`;

	const progressHandler = ({ progress }: { progress?: number }) => {
		if (typeof progress === 'number' && Number.isFinite(progress)) {
			const pct = Math.max(0, Math.min(99, Math.round(progress * 100)));
			onProgress?.(pct, `encoding in browser (${pct}%)...`);
		}
	};

	ffmpeg.on('progress', progressHandler);
	try {
		onProgress?.(2, `loading ${file.name} into wasm memory...`);
		const bytes = new Uint8Array(await file.arrayBuffer());
		await ffmpeg.writeFile(inName, bytes);
		const args = buildArgs(inName, outName);
		const exitCode = await ffmpeg.exec(args);
		if (exitCode !== 0) {
			throw new Error(`ffmpeg.wasm exited with code ${exitCode}`);
		}
		const outData = (await ffmpeg.readFile(outName)) as Uint8Array;
		const copy = new Uint8Array(outData.byteLength);
		copy.set(outData);
		const blob = new Blob([copy], { type: mimeForMediaFormat(cleanOutExt) });
		const stem = file.name.replace(/\.[^.]+$/, '');
		return { blob, outputName: `${stem}_conv.${cleanOutExt}` };
	} finally {
		ffmpeg.off?.('progress', progressHandler);
		try {
			await ffmpeg.deleteFile(inName);
		} catch {}
		try {
			await ffmpeg.deleteFile(outName);
		} catch {}
	}
}

// --- Browser Local OCR (Tesseract.js) ---

export async function runBrowserPhotoOcr(
	source: HTMLCanvasElement | Blob | string,
	onProgress?: ProgressCallback
): Promise<string> {
	onProgress?.(10, 'loading tesseract.js OCR...');
	const tesseractUrl: string = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js';
	const mod: any = await import(/* @vite-ignore */ tesseractUrl);
	const Tesseract = mod.default || mod;
	const res = await Tesseract.recognize(source, 'eng', {
		logger: (m: { status?: string; progress?: number }) => {
			if (typeof m.progress === 'number') {
				onProgress?.(Math.round(m.progress * 100), `browser ocr: ${m.status || 'recognizing'}...`);
			}
		}
	});
	return String(res?.data?.text || '').trim();
}

// --- Browser Local Whisper Transcription (Transformers.js) ---

export function formatSrtTimestamp(sec: number): string {
	const s = Math.max(0, Number(sec) || 0);
	const hrs = Math.floor(s / 3600);
	const mins = Math.floor((s % 3600) / 60);
	const secs = Math.floor(s % 60);
	const ms = Math.round((s - Math.floor(s)) * 1000);
	return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(Math.min(999, ms)).padStart(3, '0')}`;
}

export function formatVttTimestamp(sec: number): string {
	return formatSrtTimestamp(sec).replace(',', '.');
}

export function buildSrtFromChunks(chunks: TimedChunk[]): string {
	return chunks
		.map(
			(c, idx) =>
				`${idx + 1}\n${formatSrtTimestamp(c.startSec)} --> ${formatSrtTimestamp(c.endSec)}\n${c.text.trim()}\n`
		)
		.join('\n')
		.trim();
}

export function buildVttFromChunks(chunks: TimedChunk[]): string {
	const body = chunks
		.map((c) => `${formatVttTimestamp(c.startSec)} --> ${formatVttTimestamp(c.endSec)}\n${c.text.trim()}\n`)
		.join('\n');
	return `WEBVTT\n\n${body}`.trim();
}

let _whisperPipe: any = null;

async function decodeToMono16k(file: File): Promise<Float32Array> {
	const buf = await file.arrayBuffer();
	const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
	const actx = new AudioCtx();
	let decoded: AudioBuffer;
	try {
		decoded = await actx.decodeAudioData(buf);
	} finally {
		await actx.close();
	}
	const targetSr = 16000;
	const targetLen = Math.max(1, Math.ceil(decoded.duration * targetSr));
	const offline = new OfflineAudioContext(1, targetLen, targetSr);
	const src = offline.createBufferSource();
	src.buffer = decoded;
	src.connect(offline.destination);
	src.start(0);
	const rendered = await offline.startRendering();
	return rendered.getChannelData(0);
}

export async function runBrowserWhisperTranscribe(
	file: File,
	onProgress?: ProgressCallback
): Promise<{ transcript: string; srt: string; vtt: string }> {
	onProgress?.(8, 'decoding audio to 16kHz mono...');
	const audio16k = await decodeToMono16k(file);

	if (!_whisperPipe) {
		onProgress?.(18, 'loading browser whisper-tiny.en (cached after first load)...');
		const transformersUrl: string =
			'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.4.0/dist/transformers.min.js';
		const transformers: any = await import(/* @vite-ignore */ transformersUrl);
		if (transformers.env) {
			transformers.env.allowLocalModels = false;
		}
		// `navigator.gpu` exists on browsers that then hand back no adapter (Linux Chrome without the
		// flag, headless); picking WebGPU there poisons the ORT session, so require a real adapter.
		let hasWebGpu = false;
		try {
			const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
			hasWebGpu = Boolean(gpu && (await gpu.requestAdapter()));
		} catch {
			hasWebGpu = false;
		}
		const loadOpts = {
			dtype: 'q8',
			device: hasWebGpu ? 'webgpu' : 'wasm',
			progress_callback: (ev: { status?: string; progress?: number }) => {
				if (typeof ev.progress === 'number') {
					onProgress?.(Math.min(80, Math.round(20 + ev.progress * 0.6)), `whisper model: ${Math.round(ev.progress)}%`);
				}
			}
		};
		try {
			_whisperPipe = await transformers.pipeline(
				'automatic-speech-recognition',
				'onnx-community/whisper-tiny.en',
				loadOpts
			);
		} catch {
			_whisperPipe = await transformers.pipeline(
				'automatic-speech-recognition',
				'onnx-community/whisper-tiny.en',
				{ ...loadOpts, device: 'wasm' }
			);
		}
	}

	onProgress?.(85, 'transcribing locally in browser...');
	const result = await _whisperPipe(audio16k, {
		chunk_length_s: 30,
		stride_length_s: 5,
		return_timestamps: true
	});

	const rawChunks: Array<{ timestamp?: [number, number | null]; text?: string }> = result?.chunks || [];
	const timed: TimedChunk[] = rawChunks
		.filter((c) => c.text && c.text.trim())
		.map((c, idx) => {
			const st = Number(c.timestamp?.[0] ?? idx * 3);
			const en = Number(c.timestamp?.[1] ?? st + 3);
			return { startSec: st, endSec: Math.max(st + 0.2, en), text: String(c.text || '').trim() };
		});

	const transcript = String(result?.text || timed.map((t) => t.text).join(' ')).trim();
	const srt = timed.length > 0 ? buildSrtFromChunks(timed) : '';
	const vtt = timed.length > 0 ? buildVttFromChunks(timed) : '';
	onProgress?.(100, 'transcription complete');
	return { transcript, srt, vtt };
}

// --- Pure Browser Guitar-to-Tab Transcriber (WebAudio Onset + Autocorrelation) ---

const STD_GUITAR_OPEN_MIDI = [40, 45, 50, 55, 59, 64]; // E2 A2 D3 G3 B3 E4 (Strings 6..1)
const STD_STRING_LABELS = ['e|', 'B|', 'G|', 'D|', 'A|', 'E|'];

function detectFundamentalHz(frame: Float32Array, sampleRate: number): number {
	const size = frame.length;
	let rms = 0;
	for (let i = 0; i < size; i++) rms += frame[i] * frame[i];
	rms = Math.sqrt(rms / size);
	if (rms < 0.015) return -1;

	const minLag = Math.floor(sampleRate / 1100);
	const maxLag = Math.min(size - 2, Math.floor(sampleRate / 72));
	let bestLag = -1;
	let bestCorr = 0;
	let norm0 = 0;
	for (let i = 0; i < size - maxLag; i++) norm0 += frame[i] * frame[i];
	if (norm0 < 1e-6) return -1;

	for (let lag = minLag; lag <= maxLag; lag++) {
		let sum = 0;
		for (let i = 0; i < size - maxLag; i++) {
			sum += frame[i] * frame[i + lag];
		}
		const corr = sum / norm0;
		if (corr > bestCorr) {
			bestCorr = corr;
			bestLag = lag;
		}
	}
	if (bestLag <= 0 || bestCorr < 0.42) return -1;
	return sampleRate / bestLag;
}

export function buildAsciiTabFromNotes(notes: GuitarOnsetNote[], title: string): string {
	const lines = STD_STRING_LABELS.map((lbl) => `${lbl}-`);
	let lastFret = 3;

	for (let i = 0; i < notes.length; i++) {
		const midi = notes[i].midi;
		// Find lowest biomechanical cost string/fret in standard tuning
		let bestStrIdx = -1; // 0 = high e (string 1), 5 = low E (string 6)
		let bestFret = 0;
		let bestCost = 1e9;
		for (let s = 0; s < 6; s++) {
			const openMidi = STD_GUITAR_OPEN_MIDI[5 - s];
			const fret = midi - openMidi;
			if (fret < 0 || fret > 19) continue;
			const cost = fret === 0 ? 0.4 : Math.abs(fret - lastFret) * 0.7 + fret * 0.2;
			if (cost < bestCost) {
				bestCost = cost;
				bestStrIdx = s;
				bestFret = fret;
			}
		}
		if (bestStrIdx === -1) continue;
		if (bestFret > 0) lastFret = bestFret;
		const tok = String(bestFret);
		const colW = Math.max(3, tok.length + 1);
		for (let s = 0; s < 6; s++) {
			lines[s] += (s === bestStrIdx ? tok : '-').padEnd(colW, '-');
		}
		if ((i + 1) % 8 === 0 && i < notes.length - 1) {
			for (let s = 0; s < 6; s++) lines[s] += '|-';
		}
	}

	const header = [
		`# ${title} (Browser Local Guitar Tab)`,
		`- Tuning: Standard (E2 A2 D3 G3 B3 E4)`,
		`- Detected notes: ${notes.length}`,
		'',
		'```text',
		...lines.map((l) => `${l}|`),
		'```'
	];
	return header.join('\n');
}

export async function runBrowserGuitarTab(
	file: File,
	onProgress?: ProgressCallback
): Promise<string> {
	onProgress?.(15, 'decoding audio for pitch tracking...');
	const buf = await file.arrayBuffer();
	const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
	const actx = new AudioCtx();
	let decoded: AudioBuffer;
	try {
		decoded = await actx.decodeAudioData(buf);
	} finally {
		await actx.close();
	}

	const sr = decoded.sampleRate;
	const mono = decoded.getChannelData(0);
	const winSize = 2048;
	const hop = Math.max(512, Math.floor(sr * 0.08)); // 80ms step
	const detected: GuitarOnsetNote[] = [];
	let prevRms = 0;
	let lastMidi = -1;
	let lastEmitTime = -1;

	onProgress?.(45, 'tracking guitar pitches...');
	for (let pos = 0; pos + winSize < mono.length && detected.length < 96; pos += hop) {
		const slice = mono.subarray(pos, pos + winSize);
		let rms = 0;
		for (let i = 0; i < slice.length; i++) rms += slice[i] * slice[i];
		rms = Math.sqrt(rms / slice.length);

		const tSec = pos / sr;
		const isOnset = rms > 0.025 && (rms > prevRms * 1.32 || tSec - lastEmitTime > 0.32);
		prevRms = rms;
		if (!isOnset) continue;

		const hz = detectFundamentalHz(slice, sr);
		if (hz > 0) {
			const midi = Math.round(69 + 12 * Math.log2(hz / 440));
			if (midi >= 40 && midi <= 84 && (midi !== lastMidi || tSec - lastEmitTime > 0.25)) {
				detected.push({ timeSec: tSec, midi });
				lastMidi = midi;
				lastEmitTime = tSec;
			}
		}
	}

	onProgress?.(100, `detected ${detected.length} notes`);
	const stem = file.name.replace(/\.[^.]+$/, '');
	if (detected.length === 0) {
		return `# ${stem}\n\nNo clear guitar pitches detected in browser pass. Try a cleaner solo guitar clip or switch to the rig, with the laptop on, for a cleaner separation.`;
	}
	return buildAsciiTabFromNotes(detected, stem);
}
