import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { APPS, appUrl, getAppFromHost, rerouteUrl } from './apps.ts';
import { reroute } from '../hooks.ts';

const dummyFetch = globalThis.fetch;

describe('host detection & path-based routing', () => {
	it('recognizes legacy app subdomains for redirect handling', () => {
		for (const app of APPS) {
			assert.equal(getAppFromHost(`${app}.peckhamr.com`), app);
			assert.equal(getAppFromHost(`${app}.localhost:5173`), app);
		}
		assert.equal(getAppFromHost('peckhamr.com'), null);
		assert.equal(getAppFromHost('www.peckhamr.com'), null);
		assert.equal(getAppFromHost('localhost:5173'), null);
		assert.equal(getAppFromHost('unknown.peckhamr.com'), null);
		assert.equal(getAppFromHost('sub.magic.peckhamr.com'), null);
	});

	it('leaves pathnames untouched in universal reroute', () => {
		for (const urlStr of [
			'https://peckhamr.com/',
			'https://peckhamr.com/courses',
			'https://peckhamr.com/courses/api/bootstrap',
			'https://peckhamr.com/magic/api/lobby',
			'http://localhost:5173/notes/?note=quantum%2Flecture_1.md'
		]) {
			const u = new URL(urlStr);
			assert.equal(reroute({ url: u, fetch: dummyFetch }), u.pathname);
			assert.equal(rerouteUrl(u), u.pathname);
		}
	});
});

describe('appUrl helper (path-based)', () => {
	it('returns root-relative paths for home and every app', () => {
		assert.equal(appUrl('home', '/'), '/');
		assert.equal(appUrl('home', '/resume'), '/resume');
		assert.equal(appUrl('home', '/ryan_peckham_resume.pdf'), '/ryan_peckham_resume.pdf');

		for (const app of APPS) {
			assert.equal(appUrl(app, '/'), `/${app}`);
			assert.equal(appUrl(app, '/api/test'), `/${app}/api/test`);
		}
	});

	it('preserves query strings and stays idempotent on already-prefixed paths', () => {
		assert.equal(appUrl('notes', '/?note=quantum%2Flecture_1.md'), '/notes/?note=quantum%2Flecture_1.md');
		assert.equal(appUrl('cosmo', '/api?action=download&id=42'), '/cosmo/api?action=download&id=42');
		assert.equal(appUrl('magic', '/magic/api/lobby'), '/magic/api/lobby');
		assert.equal(appUrl('courses', '/courses'), '/courses');
		assert.equal(appUrl('courses', '/api/bootstrap'), '/courses/api/bootstrap');
	});
});
