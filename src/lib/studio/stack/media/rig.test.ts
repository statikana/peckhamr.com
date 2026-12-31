/** What's sent to the rig has to mean the same as the stack. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Values } from '../action.ts';
import { newStep } from '../stack.ts';
import { mediaById } from './actions.ts';
import type { Known } from './known.ts';
import { walk } from './plan.ts';
import { forRig } from './rig.ts';

const video: Known = { container: 'mov', duration: 60, video: { codec: 'h264', w: 1920, h: 1080, turned: false, oblong: false, matrix: 'bt709', fps: 30, hdr: '', deep: false }, audio: { codec: 'aac', rate: 48000, channels: 2, tracks: 1 } };
const sound: Known = { ...video, container: 'm4a', video: null };
const send = (known: Known, ...steps: Array<[string, Values?]>) => {
	const stack = steps.map(([id, values]) => newStep(mediaById.get(id)!, values));
	const it = forRig(stack, walk(Math.random().toString(), stack, known, null, new Map()), known);
	return it.why || (it as { settings: unknown }).settings;
};

test('trims and speeds in any order are one of each', () => {
	assert.deepEqual(send(video, ['trim', { from: 10, to: 40 }], ['speed', { rate: 2 }], ['trim', { from: 5, to: 10 }]), { media_type: 'video', format: 'mov', trim_start: '20.000', trim_end: '30.000', speed: 2 });
	assert.match(send(video, ['trim', { from: 10, to: 40, keep: 'cut' }]) as string, /can’t cut one out/);
	assert.match(send(video, ['speed', { rate: 4 }], ['speed', { rate: 2 }]) as string, /¼ to 4/);
	assert.match(send(sound, ['fade'], ['trim', { from: 1, to: 9 }]) as string, /“Trim” before “Fade”/);
});
test('turns and flips in any order are one of each, and the size is the one before the turn', () => {
	const turn = (...steps: Array<[string, Values?]>) => {
		const { rotate_deg = 0, flip_h = false } = send(video, ...steps) as { rotate_deg?: number; flip_h?: boolean };
		return [rotate_deg, flip_h];
	};
	assert.deepEqual(turn(['rotate', { angle: 90 }], ['flip']), [90, true]);
	assert.deepEqual(turn(['flip'], ['rotate', { angle: 90 }]), [270, true]);
	assert.deepEqual(turn(['flip', { how: 'upside down' }]), [180, true]);
	assert.deepEqual(turn(['flip'], ['rotate', { angle: 90 }], ['flip', { how: 'upside down' }], ['rotate', { angle: -90 }]), [0, false]);
	assert.deepEqual(send(video, ['rotate', { angle: 90 }], ['resize', { how: 'shortest', shortest: 720 }], ['encode', { to: 'mp4', by: 'size', most: 25, codec: 'h265' }]), { media_type: 'video', format: 'mp4', rotate_deg: 90, width: 1280, height: 720, target_mb: 25, video_codec: 'h265' });
});
test('sound goes in the converter’s order, or not at all', () => {
	assert.deepEqual(send(sound, ['clean'], ['pauses'], ['volume', { by: 3 }], ['fade'], ['loudness'], ['reverse'], ['encode', { to: 'mp3' }]), { media_type: 'audio', format: 'mp3', fade_in: 1, fade_out: 1, gain_db: 3, normalize_audio: true, voice_clean: true, strip_silence: true, reverse: true, bitrate: '192k' });
	assert.match(send(sound, ['loudness'], ['volume']) as string, /“Volume” before “Even loudness”/);
	assert.deepEqual(send(sound, ['speed', { rate: 2, pitch: 'along' }]), { media_type: 'audio', format: 'm4a', pitch_semitones: 12, speed: 2 });
	assert.match(send(video, ['fade']) as string, /to a video/);
	assert.match(send(video, ['crop']) as string, /can’t do all/);
});
