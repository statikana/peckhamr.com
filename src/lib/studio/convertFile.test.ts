import test from 'node:test';
import assert from 'node:assert/strict';
import { convertTargetsFor, convertedName, mediaKindOf, mimeForTarget, textTargetsFor } from './convertFile.ts';

test('mediaKindOf uses mime first, extension as fallback, and treats GIF as video', () => {
	assert.equal(mediaKindOf('image/jpeg', 'a.jpg'), 'image');
	assert.equal(mediaKindOf('application/octet-stream', 'IMG_0001.HEIC'), 'image');
	assert.equal(mediaKindOf('application/octet-stream', 'clip.MOV'), 'video');
	assert.equal(mediaKindOf('', 'song.flac'), 'audio');
	assert.equal(mediaKindOf('image/gif', 'loop.gif'), 'video');
	assert.equal(mediaKindOf('application/pdf', 'doc.pdf'), null);
	assert.equal(mediaKindOf('text/plain', 'notes.txt'), null);
});

test('convertTargetsFor drops the source format for images and audio, keeps it for video', () => {
	assert.ok(!convertTargetsFor('image/jpeg', 'a.jpeg').includes('jpg'));
	assert.ok(convertTargetsFor('image/jpeg', 'a.jpeg').includes('png'));
	assert.ok(convertTargetsFor('image/heic', 'IMG_1.HEIC').includes('pdf'));
	assert.ok(!convertTargetsFor('audio/mpeg', 'a.mp3').includes('pdf'));
	assert.ok(!convertTargetsFor('image/tiff', 'scan.tif').includes('tiff'));
	assert.ok(!convertTargetsFor('audio/mpeg', 'a.mp3').includes('mp3'));
	assert.ok(convertTargetsFor('video/mp4', 'a.mp4').includes('mp4'));
	assert.ok(convertTargetsFor('video/mp4', 'a.mp4').includes('mp3'));
	assert.deepEqual(convertTargetsFor('image/gif', 'a.gif'), ['mp4', 'webm', 'mov', 'mkv']);
	assert.deepEqual(convertTargetsFor('application/zip', 'a.zip'), []);
});

test('convertedName swaps the extension and never reuses the source or a taken name', () => {
	assert.equal(convertedName('photo.heic', 'jpg'), 'photo.jpg');
	assert.equal(convertedName('clip.mp4', 'mp4'), 'clip_converted.mp4');
	assert.equal(convertedName('photo.heic', 'jpg', ['Photo.JPG']), 'photo_converted.jpg');
	assert.equal(convertedName('photo.heic', 'jpg', ['photo.jpg', 'photo_converted.jpg']), 'photo_converted_2.jpg');
	assert.equal(convertedName('noext', 'png'), 'noext.png');
});

test('mimeForTarget covers image, video and audio targets', () => {
	assert.equal(mimeForTarget('jpg'), 'image/jpeg');
	assert.equal(mimeForTarget('pdf'), 'application/pdf');
	assert.equal(mimeForTarget('webm'), 'video/webm');
	assert.equal(mimeForTarget('m4a'), 'audio/mp4');
	assert.equal(mimeForTarget('zzz'), 'application/octet-stream');
});

test('textTargetsFor offers OCR for images and transcripts for anything with audio', () => {
	assert.deepEqual(textTargetsFor('image/png', 'scan.png'), ['txt']);
	assert.deepEqual(textTargetsFor('audio/mpeg', 'memo.mp3'), ['txt', 'srt', 'vtt']);
	assert.deepEqual(textTargetsFor('video/mp4', 'lecture.mp4'), ['txt', 'srt', 'vtt']);
	assert.deepEqual(textTargetsFor('image/gif', 'loop.gif'), []);
	assert.deepEqual(textTargetsFor('application/pdf', 'doc.pdf'), []);
	assert.equal(mimeForTarget('vtt'), 'text/vtt');
	assert.equal(convertedName('lecture.mp4', 'srt'), 'lecture.srt');
});
