import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captureName, recordingName, unnamed } from './names.ts';

/** Local time, wherever the test runs. */
const NOW = new Date(2026, 11, 31, 14, 5, 9).getTime();
const HOUR = 3_600_000;
const name = (own: string, type = 'image/jpeg', lastModified = NOW, photo = false) => captureName({ name: own, type, lastModified }, NOW, photo);

test('a recording has its day and time, and is known by its name until it gets a better one', () => {
	assert.equal(recordingName(NOW, 'audio/mp4;codecs=opus'), '2026-12-31 14.05 Recording.m4a');
	assert.equal(recordingName(NOW, 'audio/webm;codecs=opus'), '2026-12-31 14.05 Recording.webm');
	assert.deepEqual(unnamed(recordingName(NOW, 'audio/mp4')), { day: '2026-12-31', ext: '.m4a' });
	assert.deepEqual(unnamed('2026-12-31 14.05 Recording (2).m4a'), { day: '2026-12-31', ext: '.m4a' });
	for (const named of ['2026-12-31 14.05 Recording of Bach.m4a', '2026-12-31 Ask about the noise.m4a', 'Recording.m4a', 'New Recording 12.m4a', '2026-12-31 14.05 Recording', '2026-12-31 14.05 New Recording 3.m4a']) assert.equal(unnamed(named), null, named);
});

test('a name a phone or a clipboard made up says what it is instead', () => {
	for (const made of ['IMG_1234.jpg', 'image.jpg', 'image (2).jpg', 'IMG-20261231-WA0003.jpg', 'PXL_20261231_140512345.jpg', '20261231_140512.jpg', '0A1B2C3D-1111-2222-3333-444455556666.jpg']) assert.equal(name(made, 'image/jpeg', NOW, true), '2026-12-31 14.05 Photo.jpg', made);
	assert.equal(name('image.png', 'image/png'), '2026-12-31 14.05 Picture.png');
	assert.equal(name('', 'image/heic', NOW, true), '2026-12-31 14.05 Photo.heic');
	assert.equal(name('IMG_0042.MOV', 'video/quicktime'), '2026-12-31 14.05 Video.mov');
	assert.equal(name('Screenshot 2026-12-31 at 14.05.09.png', 'image/png'), '2026-12-31 14.05 Screenshot.png');
	assert.equal(name('blob', ''), '2026-12-31 14.05 File');
});

test('a name someone gave stays, with the day in front', () => {
	assert.equal(name('problem set 3.pdf', 'application/pdf', NOW - 90 * 24 * HOUR), '2026-12-31 14.05 problem set 3.pdf');
	assert.equal(name('2401.12345.pdf', 'application/pdf'), '2026-12-31 14.05 2401.12345.pdf');
	assert.equal(name('2026-11-09 lecture.mp4', 'video/mp4'), '2026-11-09 lecture.mp4');
	assert.equal(name('notes/../a\\b\u0007.txt', 'text/plain'), '2026-12-31 14.05 notes .. a b.txt');
	assert.equal(name('Makefile', ''), '2026-12-31 14.05 Makefile');
	assert.equal(name('archive.tar.gz', 'application/gzip'), '2026-12-31 14.05 archive.tar.gz');
	assert.equal(name('Straßenlärm – 試験.wav', 'audio/wav'), '2026-12-31 14.05 Straßenlärm – 試験.wav');
	assert.ok(name(`${'long '.repeat(80)}.pdf`, 'application/pdf').length < 180);
});

test('a photo from before says when it was taken', () => {
	const taken = new Date(2026, 11, 29, 9, 30).getTime();
	assert.equal(name('IMG_1.jpg', 'image/jpeg', taken, true), '2026-12-29 09.30 Photo.jpg');
	assert.equal(name('IMG_1.jpg', 'image/jpeg', NOW - 60_000, true), '2026-12-31 14.05 Photo.jpg');
	assert.equal(name('IMG_1.jpg', 'image/jpeg', 0, true), '2026-12-31 14.05 Photo.jpg', 'no date at all');
});
