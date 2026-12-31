/** Every setting for video and sound, with its default. `edits` are what "Apply" bakes into the file. */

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
