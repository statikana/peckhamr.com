import test from 'node:test';
import assert from 'node:assert/strict';
import { indexSourceFor, isSlowSource, normalizeExtractedText } from './extractText.ts';

test('indexSourceFor picks OCR, PDF text or transcript, and skips files with nothing to read', () => {
	assert.equal(indexSourceFor('image/jpeg', 'whiteboard.jpg'), 'ocr');
	assert.equal(indexSourceFor('application/octet-stream', 'IMG_1.HEIC'), 'ocr');
	assert.equal(indexSourceFor('application/pdf', 'slides.pdf'), 'pdf');
	assert.equal(indexSourceFor('application/octet-stream', 'Lecture 3.PDF'), 'pdf');
	assert.equal(indexSourceFor('audio/mpeg', 'memo.mp3'), 'transcript');
	assert.equal(indexSourceFor('video/mp4', 'lecture.mp4'), 'transcript');
	assert.equal(indexSourceFor('image/gif', 'loop.gif'), null);
	assert.equal(indexSourceFor('image/svg+xml', 'logo.svg'), null);
	assert.equal(indexSourceFor('text/markdown', 'notes.md'), null);
	assert.equal(indexSourceFor('application/zip', 'a.zip'), null);
});

test('only transcription counts as slow', () => {
	assert.equal(isSlowSource('transcript'), true);
	assert.equal(isSlowSource('ocr'), false);
	assert.equal(isSlowSource('pdf'), false);
});

test('normalizeExtractedText collapses layout spaces but keeps breaks', () => {
	assert.equal(normalizeExtractedText('  Hello \t  world \r\n\r\n\r\n\r\nNext  page  '), 'Hello world\n\nNext page');
	assert.equal(normalizeExtractedText('a \n b'), 'a\nb');
	assert.equal(normalizeExtractedText('   '), '');
});
