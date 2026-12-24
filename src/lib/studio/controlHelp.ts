/**
 * controlHelp.ts: the (i) text for every Studio control. Written against what the browser
 * pipeline actually does (see applyPhotoAdjustmentsToCanvas, buildVideoFfmpegArgs,
 * buildAudioFfmpegArgs), including how controls override each other.
 * Blank lines split paragraphs.
 */

export const PHOTO_HELP = {
	format: `Format of the exported file. It starts out matching the input's format.

PNG is lossless and keeps transparency. JPG is smallest for photos but has no transparency, so empty areas (like rotated corners) turn white. WebP keeps transparency and is usually smaller than JPG. AVIF only works in browsers that can encode it.

PDF puts the image on a page (see pdf page size). ICO is capped at 256 px for favicons. BMP and TIFF are uncompressed and large, and also fill transparency with white.`,

	quality: `Compression for JPG, WebP, AVIF and the image inside a PDF. Higher is sharper and bigger. PNG, BMP, TIFF and ICO ignore it.

The size on the right comes from actually encoding your current settings (≈ means it was sampled from a large image). ±0% picks the highest quality whose file isn't bigger than the original.`,

	scale: `Shrinks the export to this percentage of its size.

Only used when width/height are left at the original size and max edge isn't already shrinking the image. Priority is width/height, then max edge, then downscale %. Applied after aspect crop and before rotation.`,

	maxEdge: `Caps the longer side at this many pixels and keeps proportions. Images already smaller are never enlarged.

When it does shrink the image, downscale % is ignored. Ignored itself if you typed a custom width or height.`,

	width: `Exact export width in pixels, before rotation. Changing it from the original overrides max edge and downscale %.

With lock aspect on, height follows to keep the original image's proportions. Note: if you also pick an aspect crop, match its proportions here or the crop gets stretched.`,

	height: `Exact export height in pixels, before rotation. Changing it from the original overrides max edge and downscale %.

With lock aspect on, width follows to keep the original image's proportions. If you also pick an aspect crop, match its proportions here or the crop gets stretched.`,

	crop: `Trims the image to this shape, keeping the center. Happens first: resizing then applies to the cropped area, and rotation after that.

With a drawn crop box, this instead locks the box to the chosen shape ("free" lets you drag any shape). A custom width/height with different proportions will stretch the crop, since lock aspect follows the original image, not the crop.`,

	cropBox: `Draw opens a box over the original image: drag a corner or edge to resize it, drag inside to move it, or use the arrow keys (Shift for bigger steps). "done" shows the export again.

The box replaces the centered aspect crop and keeps the shape picked in aspect crop. It's applied before resizing and rotation, so it's drawn on the unrotated image. "clear crop" or reset removes it. Browser processing only.`,

	rotate: `Quarter turns swap width and height. Flips mirror the image. Fine angle adds on top of the quarter turns for the total rotation.`,

	fineAngle: `Small rotation on top of the 90° buttons. The canvas grows to fit, so no corners are cut off and the export gets bigger in pixels. The new corner areas are transparent (white for JPG, BMP, TIFF and PDF).

Turn on lock size to keep the pixel size and shrink the image to fit instead.`,

	brightness: `Multiplies brightness (1 = unchanged). Applied together with contrast, saturation and the color toggles, before auto-level, doc scan and sharpness.`,

	contrast: `Spreads tones apart above 1 and flattens them below 1. Auto-level runs afterwards and can stretch the result again, partly undoing a low contrast.`,

	saturation: `Color intensity: 0 is gray, 1 is unchanged, above 1 is more vivid. Grayscale, sepia and doc scan override it.`,

	sharpness: `Unsharp mask applied last, at the export resolution. Above 1 sharpens, below 1 softens.

It works per export pixel, so the same value looks stronger on a downscaled image. Skipped on exports over 16 megapixels. Runs after blur, so it can partly undo a light blur.`,

	blur: `Blur radius in export pixels, so the same value looks stronger on a downscaled image. Applied with the other color adjustments; sharpness runs afterwards.`,

	lockAspect: `When on, typing a width or height updates the other to keep the original image's proportions.

It follows the original image, not the aspect crop. It doesn't affect downscale %, max edge or rotation.`,

	lockSize: `When on, rotating keeps the export's pixel size and shrinks the image to fit inside it. When off, the canvas grows to fit the rotated image. Either way nothing gets cropped.

Quarter turns still swap width and height. Applies to browser processing.`,

	stripExif: `Removes camera metadata such as location, device and date.

Browser exports never carry it, because the image is redrawn from pixels. This switch only matters on the rig.`,

	grayscale: `Removes all color. Overrides saturation. Sepia on top still tints it brown.`,

	invert: `Makes a negative: every color is flipped. Applied after grayscale, before sepia.`,

	sepia: `Warm brown tint. Applied after grayscale and invert.`,

	autoLevel: `Stretches the darkest and lightest tones to full black and white.

Runs after brightness and contrast, so it can cancel part of what they did. Does nothing if the image already spans almost the full range.`,

	docScan: `For photos of paper or whiteboards: grayscale, stronger contrast, and evens out uneven lighting so the paper turns white and ink stays dark.

Overrides the color settings. Pairs well with PNG output and OCR.`,

	ocr: `Reads text from the exported image, after all adjustments, and shows it in the transcription panel. In the browser it uses Tesseract (English).

On the rig, a vision model reads the page and writes math as LaTeX; the hint box steers it.`
} as const;

export const PDF_HELP = {
	pages: `Which pages of the PDF become images. "Stitch vertically" stacks every page into one tall image; "stitch side by side" lines them up into one wide image. Pages of different sizes are centered on a white background.

The stitched image then goes through the photo adjustments as one picture, so a crop or rotation applies to the whole strip.`,

	dpi: `Resolution each page is rendered at, before any adjustments. Higher is sharper and bigger; 300 is best for OCR. Max edge and downscale % then apply to the rendered page.`,

	range: `Pages to include, like 1-3, 5. Only used when "custom range" is selected.`,

	pageSize: `For PDF output. "Fit" makes the page exactly the image size. Letter and A4 center the image with a small margin and turn the page sideways for landscape images. Quality sets the compression of the image inside.`,

	merge: `With several files loaded and PDF output, combines them into one PDF (one page each) instead of one PDF per file.`
} as const;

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

	transcribe: `Writes a transcript plus SRT/VTT subtitles with Whisper (English), shown in the transcription panel. It reads the original file, so edits don't change it.`,

	guitarTab: `Guesses single notes from a solo guitar recording and writes rough tab in standard tuning. Works best on clean single-note lines; chords won't come out right.`
} as const;
