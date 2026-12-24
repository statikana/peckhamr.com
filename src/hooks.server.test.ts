import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from './hooks.server.ts';
import { APPS } from './lib/apps.ts';

interface MakeEventOpts {
	method?: string;
	routeId?: string | null;
	headers?: Record<string, string>;
	body?: BodyInit | null;
}

function makeEvent(urlStr: string, methodOrOpts: string | MakeEventOpts = 'GET') {
	const opts: MakeEventOpts =
		typeof methodOrOpts === 'string' ? { method: methodOrOpts } : methodOrOpts;
	const method = opts.method ?? 'GET';
	const url = new URL(urlStr);
	const defaultBody =
		opts.body !== undefined
			? opts.body
			: method === 'POST' || method === 'PUT'
				? JSON.stringify({ hello: 'world' })
				: undefined;
	const init: RequestInit & { duplex?: 'half' } = {
		method,
		headers: opts.headers,
		body: defaultBody ?? undefined
	};
	if (defaultBody && typeof defaultBody !== 'string') {
		init.duplex = 'half';
	}
	const request = new Request(urlStr, init);
	return {
		url,
		request,
		route: { id: opts.routeId ?? null },
		params: {},
		locals: {},
		platform: undefined
	} as any;
}

describe('renamed app paths', () => {
	it('sends moved pages to where they are now, keeping path and query', async () => {
		const cases: Array<[string, string, string, number]> = [
			['https://peckhamr.com/media', 'GET', '/studio', 301],
			['https://peckhamr.com/media/', 'GET', '/studio/', 301],
			['https://peckhamr.com/media/?cosmo=fil_1&folder=fld_2', 'GET', '/studio/?cosmo=fil_1&folder=fld_2', 301],
			['https://peckhamr.com/media/x/y', 'POST', '/studio/x/y', 308],
			['https://peckhamr.com/keys/', 'GET', '/cosmo/#shared', 301],
			['https://peckhamr.com/stats-ff2c94980836/?range=30d', 'GET', '/status/visitors/?range=30d', 301]
		];
		for (const [url, method, location, status] of cases) {
			const res = await handle({
				event: makeEvent(url, method),
				resolve: async () => new Response('should not resolve')
			});
			assert.equal(res.status, status, url);
			assert.equal(res.headers.get('location'), location, url);
		}
	});

	it('leaves look-alike paths alone', async () => {
		for (const url of ['https://peckhamr.com/mediafoo', 'https://peckhamr.com/studio/', 'https://peckhamr.com/notes/media']) {
			const res = await handle({
				event: makeEvent(url, 'GET'),
				resolve: async () => new Response('resolved')
			});
			assert.equal(await res.text(), 'resolved', url);
		}
	});
});

describe('legacy subdomain -> path redirects', () => {
	it('redirects legacy <app>.peckhamr.com GET/HEAD to https://peckhamr.com/<app> with 301', async () => {
		for (const app of APPS) {
			const res = await handle({
				event: makeEvent(`https://${app}.peckhamr.com/?foo=bar&baz=1`, 'GET'),
				resolve: async () => new Response('should not resolve')
			});
			assert.equal(res.status, 301);
			assert.equal(res.headers.get('location'), `https://peckhamr.com/${app}/?foo=bar&baz=1`);
		}

		const bareRes = await handle({
			event: makeEvent('https://terminal.peckhamr.com/', 'HEAD'),
			resolve: async () => new Response('should not resolve')
		});
		assert.equal(bareRes.status, 301);
		assert.equal(bareRes.headers.get('location'), 'https://peckhamr.com/terminal');

		const subPathRes = await handle({
			event: makeEvent('https://notes.peckhamr.com/api?action=note&path=Quantum.md', 'GET'),
			resolve: async () => new Response('should not resolve')
		});
		assert.equal(subPathRes.status, 301);
		assert.equal(
			subPathRes.headers.get('location'),
			'https://peckhamr.com/notes/api?action=note&path=Quantum.md'
		);
	});

	it('redirects legacy subdomain POST/PUT/DELETE with 308 to preserve method and body', async () => {
		for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
			const res = await handle({
				event: makeEvent('https://magic.peckhamr.com/api/lobby?code=ABC123', method),
				resolve: async () => new Response('should not resolve')
			});
			assert.equal(res.status, 308);
			assert.equal(
				res.headers.get('location'),
				'https://peckhamr.com/magic/api/lobby?code=ABC123'
			);
		}
	});

	it('redirects legacy <app>.localhost:<port> to localhost:<port>/<app> in dev', async () => {
		const getRes = await handle({
			event: makeEvent('http://cosmo.localhost:5173/?tab=drops', 'GET'),
			resolve: async () => new Response('should not resolve')
		});
		assert.equal(getRes.status, 301);
		assert.equal(getRes.headers.get('location'), 'http://localhost:5173/cosmo/?tab=drops');

		const postRes = await handle({
			event: makeEvent('http://cosmo.localhost:4173/api', 'POST'),
			resolve: async () => new Response('should not resolve')
		});
		assert.equal(postRes.status, 308);
		assert.equal(postRes.headers.get('location'), 'http://localhost:4173/cosmo/api');
	});

	it('serves apex and localhost path-based routes directly without redirecting', async () => {
		let resolvedCount = 0;
		const resolve = async () => {
			resolvedCount++;
			return new Response('ok', { status: 200 });
		};

		for (const url of [
			'https://peckhamr.com/',
			'https://www.peckhamr.com/',
			'https://peckhamr.com/ryan_peckham_resume.pdf',
			'https://peckhamr.com/courses',
			'https://peckhamr.com/magic/api/lobby',
			'https://peckhamr.com/notes',
			'http://localhost:5173/courses'
		]) {
			const res = await handle({ event: makeEvent(url, 'GET'), resolve });
			assert.equal(res.status, 200);
		}
		assert.equal(resolvedCount, 7);
	});
});

describe('https enforcement', () => {
	it('redirects http://peckhamr.com to https with 308 and sends HSTS on https', async () => {
		const resolve = async () => new Response('ok', { status: 200 });

		const res = await handle({ event: makeEvent('http://peckhamr.com/cosmo?x=1', 'GET'), resolve });
		assert.equal(res.status, 308);
		assert.equal(res.headers.get('location'), 'https://peckhamr.com/cosmo?x=1');

		const ok = await handle({ event: makeEvent('https://peckhamr.com/cosmo', 'GET'), resolve });
		assert.equal(ok.status, 200);
		assert.equal(ok.headers.get('strict-transport-security'), 'max-age=31536000');
	});

	it('leaves localhost, other hosts, and TLS-terminated proxies alone', async () => {
		const resolve = async () => new Response('ok', { status: 200 });
		for (const event of [
			makeEvent('http://localhost:5173/cosmo', 'GET'),
			makeEvent('http://desktop.tailnet.ts.net/cosmo', 'GET'),
			makeEvent('http://peckhamr.com/cosmo', { headers: { 'x-forwarded-proto': 'https' } })
		]) {
			const res = await handle({ event, resolve });
			assert.equal(res.status, 200);
			assert.equal(res.headers.get('strict-transport-security'), null);
		}
	});
});
