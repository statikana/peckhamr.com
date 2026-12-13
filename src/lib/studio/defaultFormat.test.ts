import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultOutputFormat } from './defaultFormat.ts';

test('photo inputs keep their format where Studio can write it', () => {
	assert.equal(defaultOutputFormat('a.JPEG', 'image/jpeg', 'photo'), 'jpg');
	assert.equal(defaultOutputFormat('a.png', 'image/png', 'photo'), 'png');
	assert.equal(defaultOutputFormat('a.webp', '', 'photo'), 'webp');
	assert.equal(defaultOutputFormat('scan.tif', 'image/tiff', 'photo'), 'tiff');
	assert.equal(defaultOutputFormat('IMG_1.HEIC', 'image/heic', 'photo'), 'jpg');
	assert.equal(defaultOutputFormat('loop.gif', 'image/gif', 'photo'), 'png');
	assert.equal(defaultOutputFormat('doc.pdf', 'application/pdf', 'photo'), 'png');
	assert.equal(defaultOutputFormat('pasted', 'image/png', 'photo'), 'png');
	assert.equal(defaultOutputFormat('weird.xyz', '', 'photo'), 'jpg');
});

test('video and audio inputs keep their container where offered', () => {
	assert.equal(defaultOutputFormat('clip.mov', 'video/quicktime', 'video'), 'mov');
	assert.equal(defaultOutputFormat('clip.webm', '', 'video'), 'webm');
	assert.equal(defaultOutputFormat('clip.avi', 'video/x-msvideo', 'video'), 'mp4');
	assert.equal(defaultOutputFormat('memo.m4a', 'audio/mp4', 'audio'), 'm4a');
	assert.equal(defaultOutputFormat('song.flac', '', 'audio'), 'flac');
	assert.equal(defaultOutputFormat('voice.aac', '', 'audio'), 'm4a');
	assert.equal(defaultOutputFormat('rec.amr', '', 'audio'), 'mp3');
	assert.equal(defaultOutputFormat('recording', 'audio/ogg', 'audio'), 'ogg');
});
