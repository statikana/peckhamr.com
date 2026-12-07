import test from 'node:test';
import assert from 'node:assert/strict';
import {
	buildAsciiTabFromNotes,
	buildAtempoChain,
	buildAudioFfmpegArgs,
	buildSrtFromChunks,
	buildVideoFfmpegArgs,
	buildVttFromChunks,
	encodeBmp24,
	encodeTiffRgb,
	parseTimeToSeconds,
	wrapPngAsIco
} from './browserEngine.ts';

test('parseTimeToSeconds handles seconds, mm:ss, and hh:mm:ss', () => {
	assert.equal(parseTimeToSeconds('12.5'), 12.5);
	assert.equal(parseTimeToSeconds('01:30'), 90);
	assert.equal(parseTimeToSeconds('01:02:03.5'), 3723.5);
	assert.equal(parseTimeToSeconds(''), null);
	assert.equal(parseTimeToSeconds('invalid'), null);
});

test('buildAtempoChain decomposes extreme speeds into valid [0.5, 2.0] steps', () => {
	assert.deepEqual(buildAtempoChain(1.0), []);
	assert.deepEqual(buildAtempoChain(4.0), ['atempo=2.0', 'atempo=2.0']);
	assert.deepEqual(buildAtempoChain(0.25), ['atempo=0.5', 'atempo=0.5']);
});

test('buildVideoFfmpegArgs builds mp4, gif, and audio-extract pipelines accurately', () => {
	const mp4Args = buildVideoFfmpegArgs('in.mov', 'out.mp4', {
		format: 'mp4',
		videoCodec: 'h264',
		resolution: '720p',
		customW: 0,
		customH: 0,
		fps: 30,
		crf: 24,
		targetMb: 8,
		rotateDeg: 90,
		flipH: true,
		flipV: false,
		grayscale: false,
		trimStart: '5',
		trimEnd: '25',
		speed: 2.0,
		mute: false,
		normalize: true,
		gainDb: 3,
		durationSec: 60
	});
	assert.ok(mp4Args.includes('-ss'));
	assert.ok(mp4Args.includes('-t'));
	assert.ok(mp4Args.includes('libx264'));
	assert.ok(mp4Args.includes('-b:v'));
	assert.ok(mp4Args.some((a) => a.includes('scale=-2:min(ih\\,720)') && a.includes('transpose=1') && a.includes('hflip')));
	assert.ok(mp4Args.some((a) => a.includes('atempo=2.0') && a.includes('loudnorm')));

	const gifArgs = buildVideoFfmpegArgs('in.mp4', 'out.gif', {
		format: 'gif',
		videoCodec: 'h264',
		resolution: 'original',
		customW: 0,
		customH: 0,
		fps: 15,
		crf: 23,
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
		gainDb: 0
	});
	assert.ok(gifArgs.includes('-an'));
	assert.ok(gifArgs.some((a) => a.includes('palettegen') && a.includes('fps=15')));

	const mp3Args = buildVideoFfmpegArgs('in.mp4', 'out.mp3', {
		format: 'mp3',
		videoCodec: 'h264',
		resolution: 'original',
		customW: 0,
		customH: 0,
		fps: 0,
		crf: 23,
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
		gainDb: 0
	});
	assert.ok(mp3Args.includes('-vn'));
	assert.ok(mp3Args.includes('libmp3lame'));
});

test('buildAudioFfmpegArgs builds pitch, silence strip, voice clean, fade, and codec args', () => {
	const args = buildAudioFfmpegArgs('in.wav', 'out.opus', {
		format: 'opus',
		bitrate: '128k',
		sampleRate: 48000,
		channels: 1,
		trimStart: '1',
		trimEnd: '11',
		speed: 1.25,
		pitchSemitones: 2,
		gainDb: -3,
		fadeIn: 1,
		fadeOut: 1.5,
		normalize: true,
		stripSilence: true,
		voiceClean: true,
		reverse: true,
		durationSec: 20
	});
	assert.ok(args.includes('libopus'));
	assert.ok(args.includes('-ar'));
	assert.ok(args.includes('48000'));
	const af = args[args.indexOf('-af') + 1];
	assert.ok(af.includes('asetrate='));
	assert.ok(af.includes('silenceremove'));
	assert.ok(af.includes('highpass=f=85'));
	assert.ok(af.includes('areverse'));
});

test('pure binary BMP, TIFF, and ICO encoders produce valid headers', () => {
	const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
	const bmp = encodeBmp24(rgba, 2, 2);
	assert.equal(bmp[0], 0x42);
	assert.equal(bmp[1], 0x4d);
	assert.equal(bmp.byteLength, 54 + 8 * 2);

	const tiff = encodeTiffRgb(rgba, 2, 2);
	assert.equal(tiff[0], 0x49);
	assert.equal(tiff[1], 0x49);
	assert.equal(tiff[2], 42);

	const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const ico = wrapPngAsIco(fakePng, 64, 64);
	assert.equal(ico[2], 1);
	assert.equal(ico[4], 1);
	assert.equal(ico[6], 64);
	assert.equal(ico.byteLength, 22 + fakePng.byteLength);
});

test('SRT, VTT, and ASCII guitar tab generators format cleanly', () => {
	const chunks = [{ startSec: 1.25, endSec: 4.5, text: 'Quantum photonics' }];
	assert.ok(buildSrtFromChunks(chunks).includes('00:00:01,250 --> 00:00:04,500'));
	assert.ok(buildVttFromChunks(chunks).startsWith('WEBVTT'));

	const tab = buildAsciiTabFromNotes(
		[
			{ timeSec: 0, midi: 43 }, // G2 -> low E fret 3
			{ timeSec: 0.5, midi: 50 }, // D3 -> open D string
			{ timeSec: 1.0, midi: 64 } // E4 -> open high e string
		],
		'Test Riff'
	);
	assert.ok(tab.includes('e|-'));
	assert.ok(tab.includes('E|-3-'));
});
