/** Every setting Studio has, with its default. `edits` are what "Apply" bakes into the file. */
import type { CropRect } from './crop.ts';

export type PdfPages = 'all' | 'current' | 'stitch' | 'stitch-h' | 'range';

export const PHOTO_OUTPUT = { format: 'jpg', quality: 88, lockAspect: true, lockSize: false, stripExif: true };
export const PHOTO_EDITS = {
	ocr: false,
	ocrHint: '',
	scalePct: 100,
	maxDim: 0,
	/** 0 = as it is. */
	width: 0,
	height: 0,
	rotateDeg: 0,
	fineAngle: 0,
	flipH: false,
	flipV: false,
	/** A key of CROP_ASPECTS, or 'free'. */
	cropAspect: 'free',
	/** A drawn crop box, as fractions of the source. Replaces the centered aspect crop. */
	cropRect: null as CropRect | null,
	brightness: 1,
	contrast: 1,
	saturation: 1,
	sharpness: 1,
	blurPx: 0,
	grayscale: false,
	invert: false,
	sepia: false,
	autocontrast: false,
	docScan: false
};
export type PhotoSettings = typeof PHOTO_OUTPUT & typeof PHOTO_EDITS;

export const PDF_DEFAULTS = {
	pages: 'all' as PdfPages,
	range: '',
	dpi: 200,
	layout: 'fit' as 'fit' | 'letter' | 'a4',
	/** Several files in one PDF. */
	merge: true
};
export type PdfSettings = typeof PDF_DEFAULTS;

export const VIDEO_OUTPUT = { format: 'mp4', codec: 'h264', crf: 23 };
export const VIDEO_EDITS = {
	resolution: 'original',
	fps: 0,
	targetMb: 0,
	rotateDeg: 0,
	flipH: false,
	flipV: false,
	grayscale: false,
	trimStart: '',
	trimEnd: '',
	speed: 1,
	mute: false,
	normalize: false,
	gainDb: 0,
	transcribe: false,
	burnSubs: false
};
export type VideoSettings = typeof VIDEO_OUTPUT & typeof VIDEO_EDITS;

export const AUDIO_OUTPUT = { format: 'mp3', bitrate: '192k', sampleRate: 0, channels: 0 };
export const AUDIO_EDITS = {
	trimStart: '',
	trimEnd: '',
	speed: 1,
	pitch: 0,
	gainDb: 0,
	fadeIn: 0,
	fadeOut: 0,
	normalize: false,
	stripSilence: false,
	voiceClean: false,
	reverse: false,
	transcribe: false
};
export type AudioSettings = typeof AUDIO_OUTPUT & typeof AUDIO_EDITS;

/** What the rig is asked for: the names its Studio code knows (~/statikana/rig-runner). */
export function rigPhoto(p: PhotoSettings, pdf: PdfSettings, page: number, natural: { w: number; h: number }) {
	return {
		media_type: 'photo',
		format: p.format,
		quality: p.quality,
		scale_pct: p.scalePct,
		max_dim: p.maxDim,
		width: p.width !== natural.w ? p.width : 0,
		height: p.height !== natural.h ? p.height : 0,
		rotate_deg: p.rotateDeg + p.fineAngle,
		flip_h: p.flipH,
		flip_v: p.flipV,
		crop_aspect: p.cropAspect,
		crop_rect: p.cropRect,
		brightness: p.brightness,
		contrast: p.contrast,
		saturation: p.saturation,
		sharpness: p.sharpness,
		grayscale: p.grayscale,
		invert: p.invert,
		autocontrast: p.autocontrast,
		doc_scan: p.docScan,
		strip_exif: p.stripExif,
		transcribe: p.ocr,
		transcribe_hint: p.ocrHint,
		pdf_page: page,
		pdf_page_mode: pdf.pages,
		pdf_page_range: pdf.range,
		pdf_dpi: pdf.dpi,
		pdf_page_layout: pdf.layout
	};
}

export const rigVideo = (v: VideoSettings) => ({
	media_type: 'video',
	format: v.format,
	video_codec: v.codec,
	resolution: v.resolution,
	fps: v.fps,
	crf: v.crf,
	target_mb: v.targetMb,
	rotate_deg: v.rotateDeg,
	flip_h: v.flipH,
	flip_v: v.flipV,
	grayscale: v.grayscale,
	trim_start: v.trimStart,
	trim_end: v.trimEnd,
	speed: v.speed,
	mute_audio: v.mute,
	normalize_audio: v.normalize,
	gain_db: v.gainDb,
	transcribe: v.transcribe,
	burn_subtitles: v.burnSubs
});

export const rigAudio = (a: AudioSettings) => ({
	media_type: 'audio',
	format: a.format,
	bitrate: a.bitrate,
	sample_rate: a.sampleRate,
	channels: a.channels,
	trim_start: a.trimStart,
	trim_end: a.trimEnd,
	speed: a.speed,
	pitch_semitones: a.pitch,
	gain_db: a.gainDb,
	fade_in: a.fadeIn,
	fade_out: a.fadeOut,
	normalize_audio: a.normalize,
	strip_silence: a.stripSilence,
	voice_clean: a.voiceClean,
	reverse: a.reverse,
	transcribe: a.transcribe
});
