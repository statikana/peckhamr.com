/**
 * controlHelp.ts: the (i) text for the controls for video and sound. Written against what the browser
 * pipeline actually does (see buildVideoFfmpegArgs,
 * buildAudioFfmpegArgs), including how controls override each other.
 * Blank lines split paragraphs.
 */

export const VIDEO_HELP = {
	format: `Container for the export. It starts out matching the input's format.

MP4 plays everywhere. WebM uses the VP encoder. Animated GIF has no audio and defaults to 12 fps and at most 640 px wide unless you set a resolution.

The "extract audio" options drop the picture and keep only the sound; speed, audio gain and loudnorm still apply, the video settings don't.`,

	codec: `In the browser, WebM and the VP9 choice use the VP encoder; everything else is H.264. H.265 only takes effect on the rig.`,

	resolution: `Caps the height (720p = 720 px tall) and keeps proportions. Never enlarges a smaller video. For GIFs it replaces the default 640 px width cap.`,

	fps: `Drops or repeats frames to reach this rate. "Original" keeps the source rate, except GIFs, which default to 12 fps.`,

	crf: `Constant quality: lower is better and bigger. Around 18 looks near-lossless, 28 is small. Ignored for GIFs and audio extraction.

If target max MB is set, its bitrate cap decides the size and CRF matters less.`,

	targetMb: `Aims for a file about this size by capping the bitrate. The math uses the trimmed length divided by speed, so set trim and speed first. 0 turns it off.`,

	trimStart: `Where the export starts, in seconds or hh:mm:ss. The "[ set start" button under the preview copies the playhead. Applied before speed, so the result lasts (end − start) ÷ speed.`,

	trimEnd: `Where the export ends, in seconds or hh:mm:ss. "set end ]" copies the playhead. Leave empty for the end of the video.`,

	speed: `Plays faster or slower. Audio keeps its pitch (tempo change). Changes the final length, which target max MB accounts for.`,

	gain: `Volume change in dB. Applied before loudnorm; with loudnorm on, the final loudness is set by loudnorm. Ignored when strip audio is on.`,

	rotate: `Quarter turns and mirrors applied to every frame. Quarter turns swap width and height.`,

	mute: `Removes the audio track. Audio gain and loudnorm are then ignored.`,

	loudnorm: `Normalizes loudness to a standard level (EBU R128) so quiet and loud clips match. Runs after audio gain.`,

	grayscale: `Removes color from every frame.`,

	transcribe: `Writes a transcript plus SRT/VTT subtitles of the speech with Whisper (English), shown in the transcription panel.

It reads the original file, so trim and speed don't change the transcript.`,

	burnSubs: `Draws the transcript onto the picture. Only works on the rig; the browser ignores it.`
} as const;

export const AUDIO_HELP = {
	format: `It starts out matching the input's format. MP3, M4A, Ogg and Opus are compressed and use the bitrate. WAV and FLAC are lossless and ignore it.`,

	bitrate: `Quality vs size for compressed formats. 192 kbps is fine for most music, 64 kbps is plenty for voice. Ignored for WAV and FLAC.`,

	sampleRate: `Resamples the audio. "Original" keeps it. Lower rates lose treble; 16000 Hz is what speech recognition uses.`,

	channels: `Mono mixes both sides into one channel and roughly halves uncompressed size. "Original" keeps it.`,

	trimStart: `Where the export starts, in seconds or mm:ss. The "[ set start" button under the waveform copies the playhead. Applied first; speed then changes the length of what's left.`,

	trimEnd: `Where the export ends, in seconds or mm:ss. Leave empty for the end of the file.`,

	speed: `Changes tempo without changing pitch. Combines with the pitch slider; both apply.`,

	pitch: `Shifts pitch in semitones without changing length. 12 is one octave. Combines with speed.`,

	gain: `Volume change in dB. Normalize runs afterwards and sets the overall loudness anyway.`,

	fade: `Fade lengths in seconds. Fade out is timed from the end of the trimmed, speed-adjusted clip. With strip silence on, the clip gets shorter, so fade-out can land early.`,

	normalize: `Sets loudness to a standard level (EBU R128). Runs after gain and fades.`,

	stripSilence: `Cuts pauses quieter than −42 dB that last longer than about half a second. Shortens the file, which throws off fade-out timing.`,

	voiceClean: `Keeps roughly 85 Hz to 8 kHz, the speech range, cutting rumble and hiss. Good for voice memos.`,

	reverse: `Plays the audio backwards. Applied last, so a fade in becomes a fade at the end.`,

	transcribe: `Writes a transcript plus SRT/VTT subtitles with Whisper (English), shown in the transcription panel. It reads the original file, so edits don't change it.`
} as const;
