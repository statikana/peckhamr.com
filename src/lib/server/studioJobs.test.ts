import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalAction, studioHeader } from './studioJobs.ts';

test('canonicalAction maps legacy media_* actions and passes everything else through', () => {
	assert.equal(canonicalAction('media_pending'), 'studio_pending');
	assert.equal(canonicalAction('media_ack'), 'studio_ack');
	assert.equal(canonicalAction('media_upload_output'), 'studio_upload_output');
	assert.equal(canonicalAction('media_job'), 'studio_job');
	assert.equal(canonicalAction('media_download'), 'studio_download');
	assert.equal(canonicalAction('studio_pending'), 'studio_pending');
	assert.equal(canonicalAction('list'), 'list');
	assert.equal(canonicalAction('toString'), 'toString');
});

test('studioHeader prefers x-studio-* and falls back to x-media-*', () => {
	assert.equal(studioHeader(new Headers({ 'X-Studio-Job': '1' }), 'job'), '1');
	assert.equal(studioHeader(new Headers({ 'X-Media-Job': '1' }), 'job'), '1');
	assert.equal(studioHeader(new Headers({ 'X-Studio-Options': 'a', 'X-Media-Options': 'b' }), 'options'), 'a');
	assert.equal(studioHeader(new Headers(), 'job'), null);
});
