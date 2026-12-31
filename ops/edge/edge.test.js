/** node --test ops/edge/ : the Worker with a fake rig and a fake KV. */
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { fromCopy, keptAs, look, needs, read, refuses, steady, limit } from './last-copy.js';

limit.fetches = 20;

const HOUR = 3600_000;
const NOON = Date.UTC(2026, 11, 26, 12);
const HTML = 'text/html';
const JS = 'text/javascript';

/** KV that counts, and can be told to fail. */
function fakeKv() {
	const kept = new Map();
	const did = { get: 0, put: 0, delete: 0 };
	return {
		kept,
		did,
		index: () => JSON.parse(kept.get('index') ?? 'null'),
		async get(key, type) {
			did.get++;
			const v = kept.get(key);
			if (v === undefined) return null;
			return type === 'json' ? JSON.parse(v) : typeof v === 'string' ? new TextEncoder().encode(v).buffer : v;
		},
		async put(key, value) {
			did.put++;
			kept.set(key, value);
		},
		async delete(key) {
			did.delete++;
			kept.delete(key);
		},
		list: async () => ({ keys: [...kept.keys()].map((name) => ({ name })) })
	};
}

/** The site: `pages` by address, each a body or [body, headers, status]. A page's nonce is new each time, like the real one's. */
function fakeRig(more = {}) {
	const rig = {
		off: false,
		asked: [],
		version: 'v1',
		pages: {
			'/': page('<link href="./_app/immutable/assets/a.1.css"><a href="/work/magic">Magic</a><a href="/blog">Blog</a><a href="/cosmo/">Cosmo</a><a href="/blog/write/">Write</a><script>import("./_app/immutable/entry/app.1.js")</script>'),
			'/resume/': page('<a href="/ryan_peckham_resume.pdf?v=1">PDF</a>'),
			'/blog/': page('<a href="/blog/flight">First flight</a><link href="/icon-192.png">', { 'cache-control': 'private, no-cache' }),
			'/blog/flight/': page('<script>{data:{body:"It flew.\\n\\n![from below](plane.jpg)"}}</script>', { 'cache-control': 'private, no-cache' }),
			'/terminal/': page('terminal'),
			'/work/magic/': page('Magic', { 'cache-control': 'private, no-cache' }),
			'/blog/picture/plane.jpg': ['jpeg', { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=300', etag: '"p1"' }],
			'/ryan_peckham_resume.pdf': ['pdf', { 'content-type': 'application/pdf' }],
			'/icon-192.png': ['png', { 'content-type': 'image/png', etag: '"i1"' }],
			'/_app/immutable/assets/a.1.css': ['@font-face{src:url(./f.1.woff2)format("woff2"),url(./f.1.ttf)}', { 'content-type': 'text/css' }],
			'/_app/immutable/assets/f.1.woff2': ['font', { 'content-type': 'font/woff2' }],
			'/_app/immutable/entry/app.1.js': ['()=>import(`../nodes/0.1.js`),()=>import(`../nodes/1.1.js`),()=>import(`../nodes/22.1.js`)', { 'content-type': JS }],
			'/_app/immutable/nodes/0.1.js': ['import{a}from"../chunks/c.1.js";', { 'content-type': JS }],
			'/_app/immutable/nodes/1.1.js': ['export{}', { 'content-type': JS }],
			'/_app/immutable/nodes/22.1.js': ['cosmo', { 'content-type': JS }],
			'/_app/immutable/chunks/c.1.js': ['export{}', { 'content-type': JS }],
			...more
		},
		async answer(url, init = {}) {
			const path = new URL(url, 'https://origin.test').pathname;
			const h = new Headers(init.headers);
			rig.asked.push({ url: String(url), path, method: init.method ?? 'GET', headers: h });
			if (rig.off) return new Response('error code: 1033', { status: 530 });
			const mark = { 'x-peckhamr-origin': '1' };
			if (path === '/_app/version.json') return Response.json({ version: rig.version }, { headers: mark });
			let p = rig.pages[path];
			if (typeof p === 'function') p = p();
			if (!p) return new Response('Not found', { status: 404, headers: mark });
			const [body, headers = {}, status = 200] = [p].flat();
			if (headers.etag && h.get('if-none-match') === headers.etag) return new Response(null, { status: 304, headers: mark });
			return new Response(body, { status, headers: { ...mark, ...headers } });
		}
	};
	return rig;
}
let nonces = 0;
const page = (body, headers = {}) => () => {
	const nonce = `n${++nonces}`;
	return [`<html><body data-x="y"><script nonce="${nonce}"></script>${body}</body></html>`, { 'content-type': HTML, 'content-security-policy': `script-src 'nonce-${nonce}'`, ...headers }];
};
const lookAt = (rig, kv, now) => look(kv, (path, headers) => rig.answer(path, { headers }), now);

/** The Worker itself, fresh: it remembers things between requests. */
let load = 0;
async function edge(rig, kv = fakeKv()) {
	const { default: worker } = await import(`./worker.js?${++load}`);
	mock.method(globalThis, 'fetch', (url, init) => rig.answer(url, init));
	const env = { ORIGIN_HOST: 'origin.peckhamr.com', ORIGIN_SECRET: 'secret', COPY: kv };
	const waits = mock.method(globalThis, 'setTimeout', (fn) => void queueMicrotask(fn));
	const ask = (path, headers = {}, method = 'GET') => worker.fetch(new Request(`https://peckhamr.com${path}`, { method, headers }), env);
	return { ask, env, waits, browse: (path) => ask(path, { accept: 'text/html,*/*' }), cron: () => worker.scheduled({}, env) };
}
beforeEach(() => {
	mock.restoreAll();
	read.at = 0;
	for (const k of ['log', 'error']) mock.method(console, k, () => {});
});

// ------------------------------------------------------------------ what gets in

test('the list has the public pages, and nothing else', () => {
	for (const p of ['/', '/resume/', '/ryan_peckham_resume.pdf', '/blog/', '/blog/first-flight/', '/blog/picture/my%20photo.jpg', '/work/m-ast/', '/terminal/', '/studio/', '/tex/', '/_app/immutable/chunks/a_-B.js', '/_app/immutable/workers/x.js', '/icon-192.png']) assert.ok(keptAs(p), p);
	for (const p of ['/up', '/cosmo/', '/cosmo/api', '/notes/', '/status/', '/blog/write/', '/blog/a/b/', '/blog/__data.json', '/__data.json', '/work/', '/work/a/b/', '/api/auth', '/courses/', '/studio/api', '/api/tex', '/_app/version.json', '/_app/immutable/chunks/../../env.js', '/blog/picture/a/b', '/magic/', '/k/token/'])
		assert.equal(keptAs(p), undefined, p);
});

test('what may be kept', () => {
	const answer = (headers, status = 200) => new Response('x', { status, headers: { 'x-peckhamr-origin': '1', ...headers } });
	assert.equal(refuses(keptAs('/'), answer({})), '');
	assert.equal(refuses(keptAs('/blog/'), answer({ 'cache-control': 'private, no-cache' })), '');
	for (const [path, res] of [
		['/', answer({ 'cache-control': 'private' })],
		['/resume/', answer({ 'cache-control': 'Private, no-cache' })],
		['/blog/', answer({ 'cache-control': 'private, no-store' })],
		['/', answer({ 'cache-control': 'No-Store' })],
		['/', answer({ 'set-cookie': 'a=b' })],
		['/', answer({}, 404)],
		['/', answer({ location: '/x' }, 302)],
		['/', new Response('from Cloudflare')],
		['/cosmo/', answer({})]
	])
		assert.ok(refuses(keptAs(path), res), path);
});

test('a look keeps the public pages with what they use, and asks as nobody', async () => {
	const [rig, kv] = [fakeRig(), fakeKv()];
	await lookAt(rig, kv, NOON);
	const { files } = kv.index();
	assert.deepEqual(Object.keys(files).sort(), Object.keys(rig.pages).filter((p) => !p.includes('/22.')).sort());
	assert.ok(rig.asked.every((a) => a.method === 'GET' && !a.headers.has('cookie') && (keptAs(a.path) || a.path === '/_app/version.json')));
	assert.ok(!rig.asked.some((a) => /cosmo|write/.test(a.path)), 'links to other places are not even followed');
});

test('a page that turns private leaves the copy', async () => {
	const [rig, kv] = [fakeRig(), fakeKv()];
	await lookAt(rig, kv, NOON);
	rig.pages['/blog/flight/'] = page('draft', { 'cache-control': 'private, no-store' });
	rig.pages['/resume/'] = page('signed in as Ryan', { 'cache-control': 'private' });
	rig.pages['/work/magic/'] = page('hello Ryan', { 'cache-control': 'private', 'set-cookie': 's=1' });
	await lookAt(rig, kv, NOON + HOUR);
	await lookAt(rig, kv, NOON + 2 * HOUR);
	assert.deepEqual(['/blog/flight/', '/resume/', '/work/magic/', '/blog/picture/plane.jpg'].filter((p) => kv.index().files[p]), []);
	assert.ok(![...kv.kept.keys()].some((k) => /flight|resume|magic|plane/.test(k)), 'the contents are gone too');
	assert.ok(![...kv.kept.values()].some((v) => /Ryan|draft/.test(typeof v === 'string' ? v : new TextDecoder().decode(v))));
});

// ------------------------------------------------------------------ when, and how much

test('only what is new or changed is written', async () => {
	const [rig, kv] = [fakeRig(), fakeKv()];
	await lookAt(rig, kv, NOON);
	assert.equal(kv.did.put, 15 + 1);
	assert.equal(await lookAt(rig, kv, NOON + 10 * 60_000), 'not yet');

	// Nothing changed but the nonces: only the time.
	rig.asked = [];
	await lookAt(rig, kv, NOON + HOUR);
	assert.equal(kv.did.put, 16 + 1);
	assert.equal(kv.index().at, NOON + HOUR);
	assert.ok(!rig.asked.some((a) => a.path.includes('/immutable/')), 'files that never change are not asked for again');

	rig.pages['/blog/flight/'] = page('better words', { 'cache-control': 'private, no-cache' });
	delete rig.pages['/work/magic/'];
	await lookAt(rig, kv, NOON + 2 * HOUR);
	assert.equal(kv.did.put, 17 + 2);
	assert.equal(kv.index().files['/work/magic/'], undefined);
	assert.equal(kv.index().files['/blog/picture/plane.jpg'], undefined);
});

test('a kept page and its policy have the same nonce', async () => {
	const [rig, kv] = [fakeRig(), fakeKv()];
	await lookAt(rig, kv, NOON);
	await lookAt(rig, kv, NOON + HOUR);
	const res = await fromCopy(new Request('https://peckhamr.com/'), kv, NOON + 2 * HOUR);
	const nonce = /nonce-(n\d+)/.exec(res.headers.get('content-security-policy'))[1];
	assert.ok((await res.text()).includes(`nonce="${nonce}"`));
});

test('a failed look changes nothing', async () => {
	for (const breaks of [
		(rig) => (rig.off = true),
		(rig) => (rig.pages['/work/magic/'] = ['oops', {}, 500]),
		(rig) => (rig.pages['/terminal/'] = () => { throw new Error('connection lost'); }) // prettier-ignore
	]) {
		const [rig, kv] = [fakeRig(), fakeKv()];
		await lookAt(rig, kv, NOON);
		const before = kv.kept.get('index');
		rig.pages['/blog/flight/'] = page('new words', { 'cache-control': 'private, no-cache' });
		breaks(rig);
		await assert.rejects(lookAt(rig, kv, NOON + HOUR));
		assert.equal(kv.kept.get('index'), before);
		for (const { key } of Object.values(kv.index().files)) assert.ok(kv.kept.has(key), key);
	}
});

test('a look that is too much for one run goes on in the next', async () => {
	const links = Array.from({ length: 120 }, (_, i) => `<img src="/blog/picture/${i}.jpg">`).join('');
	const pictures = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`/blog/picture/${i}.jpg`, [`jpeg ${i}`, { 'content-type': 'image/jpeg', etag: `"${i}"` }]]));
	const [rig, kv] = [fakeRig({ ...pictures, '/blog/flight/': page(links, { 'cache-control': 'private, no-cache' }) }), fakeKv()];
	const runs = async (from) => {
		let n = 0;
		for (; kv.index()?.at !== from + n * 600_000 && n < 20; n++) {
			rig.asked = [];
			await lookAt(rig, kv, from + n * 600_000);
			assert.ok(rig.asked.length <= 20, `${rig.asked.length} fetches`);
			if (kv.index()?.at === from + n * 600_000) break;
		}
		return n + 1;
	};
	assert.ok((await runs(NOON)) < 10);
	assert.equal(Object.keys(kv.index().files).length, 15 - 1 + 120);
	assert.equal(kv.kept.has('look'), false);
	// The same when nothing is new, though there's little to write down.
	const before = kv.did.put;
	const n = await runs(NOON + 4 * HOUR);
	assert.ok(n > 1);
	assert.equal(kv.did.put, before + n);
});

test('a deploy during a look starts it over', async () => {
	const [rig, kv] = [fakeRig(), fakeKv()];
	const terminal = rig.pages['/terminal/'];
	rig.pages['/terminal/'] = () => ((rig.version = 'v2'), terminal());
	assert.match(await lookAt(rig, kv, NOON), /new version/);
	assert.equal(kv.index(), null);
	rig.pages['/'] = page('the new front page');
	await lookAt(rig, kv, NOON + 600_000);
	assert.equal(kv.index().version, 'v2');
	assert.match(new TextDecoder().decode(kv.kept.get(kv.index().files['/'].key)), /the new front page/);
});

test('the worst day stays under what the free plan allows', async () => {
	const [rig, kv] = [fakeRig(), fakeKv()];
	const app = Object.keys(rig.pages).filter((p) => p.includes('immutable'));
	const start = Date.UTC(2026, 11, 26);
	// A deploy every two hours that changes every page and brings 60 new scripts.
	for (let i = 0; i < 144; i++) {
		if (i % 12) {
			await lookAt(rig, kv, start + i * 600_000);
			continue;
		}
		rig.version = `v${i}`;
		const scripts = Array.from({ length: 60 }, (_, n) => `/_app/immutable/chunks/x${n}.${i}.js`);
		for (const p of Object.keys(rig.pages)) if (p.includes('/chunks/x')) delete rig.pages[p];
		for (const s of scripts) rig.pages[s] = [`export{}`, { 'content-type': JS }];
		rig.pages['/'] = page(`deploy ${i}` + [...app, ...scripts].map((s) => `<link href="${s}">`).join(''));
		await lookAt(rig, kv, start + i * 600_000);
	}
	assert.ok(kv.did.put > 500 && kv.did.put <= 1000, `${kv.did.put} writes`);
	for (const { key } of Object.values(kv.index().files)) assert.ok(kv.kept.has(key), 'what there is, is whole');
	// The next day it catches up.
	for (let i = 0; i < 6; i++) await lookAt(rig, kv, start + 24 * HOUR + i * 600_000);
	assert.equal(kv.index().version, 'v132');
});

test('what a script or stylesheet needs', () => {
	const at = '/_app/immutable/nodes/7.js';
	assert.deepEqual(needs(at, JS, 'import{a}from"../chunks/a.js";import"../chunks/b.js";e(()=>import(`../chunks/c.js`),[]);new URL(`../assets/d.mjs`,import.meta.url);const s="../chunks/no.js"'), ['a.js', 'b.js', 'c.js'].map((f) => `/_app/immutable/chunks/${f}`).concat('/_app/immutable/assets/d.mjs'));
	const later = 'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["../chunks/a.js","../assets/katex.css"])))=>i.map(i=>d[i]);';
	assert.deepEqual(needs(at, JS, later), ['/_app/immutable/chunks/a.js', '/_app/immutable/assets/katex.css']);
	assert.deepEqual(needs('/_app/immutable/entry/app.1.js', JS, later), [], 'that would be every page there is');
	assert.deepEqual(needs('/', HTML, '<img src="https://other.example/icon-192.png"><a href="//other.example/work/x/">'), []);
	const post = 'body:"![[Over the field.JPG|300]] ![a](pics/b%20c.png \\"title\\") ![](<d e.webp>) ![x](https://other.example/f.png) ![no](notes.md)"';
	assert.deepEqual(needs('/blog/x/', HTML, post), ['Over%20the%20field.JPG', 'b%20c.png', 'd%20e.webp', 'f.png'].map((n) => `/blog/picture/${n}`));
	assert.equal(steady('<a href="/cdn-cgi/l/email-protection#a1b2">x</a><i data-cfemail="ff00">'), steady('<a href="/cdn-cgi/l/email-protection#0099">x</a><i data-cfemail="1234">'));
});

// ------------------------------------------------------------------ the Worker

test('while the rig answers, visitors get the rig', async () => {
	const [rig, kv] = [fakeRig(), fakeKv()];
	const e = await edge(rig, kv);
	await e.cron();
	kv.did.get = 0;
	rig.pages['/cosmo/api'] = ['{"ok":false}', { 'content-type': 'application/json' }, 503];
	const home = await e.browse('/');
	assert.equal(home.headers.get('x-peckhamr-copy'), null);
	assert.ok(!(await home.text()).includes('This is a copy'));
	assert.equal(await (await e.ask('/cosmo/api')).text(), '{"ok":false}', 'the site’s own errors pass through');
	assert.equal(kv.did.get, 0);
	const { headers } = rig.asked.find((a) => a.path === '/cosmo/api');
	assert.deepEqual([headers.get('x-origin-auth'), headers.get('x-peckhamr-host')], ['secret', 'peckhamr.com']);
});

test('while it is off, visitors get the copy, and the offline page for the rest', async () => {
	const [rig, kv] = [fakeRig(), fakeKv()];
	const e = await edge(rig, kv);
	await e.cron();
	rig.off = true;

	const home = await e.browse('/?utm=x');
	assert.deepEqual([home.status, home.headers.get('cache-control'), home.headers.get('content-type')], [200, 'no-store', HTML]);
	const html = await home.text();
	assert.match(html, /<body data-sveltekit-reload data-x="y"><p role="status"[^>]*>This is a copy from \w+ \d+ at \d+:\d\d [AP]M E[SD]T\. The computer this site runs on is off or restarting right now\.<\/p>/);
	assert.match((await e.ask('/_app/immutable/chunks/c.1.js')).headers.get('cache-control'), /immutable/);
	assert.equal(await (await e.ask('/ryan_peckham_resume.pdf?v=1')).text(), 'pdf');
	const work = await e.browse('/work/magic');
	assert.deepEqual([work.status, work.headers.get('location')], [308, '/work/magic/']);

	for (const path of ['/cosmo/', '/courses', '/work/unknown/', '/blog/write/', '/notes/']) {
		const res = await e.browse(path);
		assert.equal(res.status, 503);
		assert.match(await res.text(), /Back soon/);
	}
	for (const [path, method] of [['/cosmo/api', 'GET'], ['/', 'POST'], ['/blog/__data.json', 'GET'], ['/_app/version.json', 'GET']]) {
		const res = await e.ask(path, {}, method);
		assert.equal(res.status, 503, path);
		assert.equal((await res.json()).ok, false);
	}
	assert.equal((await e.ask('/', {}, 'HEAD')).status, 503);
});

test('a page that half works says which half, and the offline page links to what there is', async () => {
	const [rig, kv] = [fakeRig({ '/studio/': page('Studio') }), fakeKv()];
	const e = await edge(rig, kv);
	await e.cron();
	rig.off = true;
	assert.match(await (await e.browse('/studio/')).text(), /restarting right now\. Pictures and PDFs still work/);
	const courses = await (await e.browse('/courses/')).text();
	assert.match(courses, /The course planner runs on a computer at home/);
	assert.match(courses, /<a href="\/studio\/">Studio<\/a>/);
	assert.doesNotMatch(courses, /href="\/tex\/"/, 'TeX isn’t in this copy');
	const none = await edge(rig, fakeKv());
	read.at = 0;
	assert.doesNotMatch(await (await none.browse('/courses/')).text(), /<nav>/);
});

test('a part that is too big is left out, and downloaded only once', async () => {
	const big = '/_app/immutable/assets/video.1.wasm';
	let sent = 0;
	const flood = () => [new ReadableStream({ pull: (c) => (sent < 40 ? (sent++, c.enqueue(new Uint8Array(1_000_000))) : c.close()) }), { 'content-type': 'application/wasm' }];
	const [rig, kv] = [fakeRig({ '/studio/': page(`<link href="${big}">`), [big]: flood }), fakeKv()];
	await lookAt(rig, kv, NOON);
	assert.ok(sent < 5, `${sent} MB downloaded of 40`);
	assert.deepEqual([kv.index().files[big], kv.index().left], [undefined, [big]]);
	for (let h = 1; h < 4; h++) await lookAt(rig, kv, NOON + h * HOUR);
	assert.equal(rig.asked.filter((a) => a.path === big).length, 1);
	assert.deepEqual(kv.index().left, [big]);
});

test('the copy waits for the retries', async () => {
	const [rig, kv] = [fakeRig(), fakeKv()];
	const e = await edge(rig, kv);
	await e.cron();
	rig.asked = [];
	let left = 2;
	const { answer } = rig;
	rig.answer = (...a) => ((rig.off = left-- > 0), answer(...a));
	assert.equal((await e.browse('/')).headers.get('x-peckhamr-copy'), null, 'back after two tries: a restart');
	assert.equal(e.waits.mock.callCount(), 2);
	left = Infinity;
	await e.browse('/');
	assert.equal(e.waits.mock.callCount(), 4);
	await e.browse('/terminal/');
	assert.equal(e.waits.mock.callCount(), 4, 'the files of that page don’t wait again');
	left = 0;
	assert.equal((await e.browse('/')).headers.get('x-peckhamr-copy'), null, 'but each asks the rig first');
});

test('/up never comes from the copy', async () => {
	const [rig, kv] = [fakeRig(), fakeKv()];
	const e = await edge(rig, kv);
	await e.cron();
	for (const method of ['GET', 'HEAD']) {
		rig.off = false;
		assert.equal((await e.ask('/up', {}, method)).status, 200);
		rig.off = true;
		kv.did.get = 0;
		assert.equal((await e.ask('/up', { accept: 'text/html' }, method)).status, 503);
		assert.equal(kv.did.get, 0);
	}
	rig.off = false;
	rig.pages['/up'] = ['no database', {}, 500];
	assert.equal((await e.ask('/up')).status, 503);
});

test('the secret and cookies only ever go to the rig', async () => {
	const rig = fakeRig();
	const e = await edge(rig);
	for (const path of ['//other.example/x', '/\\other.example/', '/@other.example/', '/x?u=//other.example']) await e.ask(path, { cookie: 'session' });
	assert.ok(rig.asked.every((a) => new URL(a.url).host === 'origin.peckhamr.com'));
});

test('without KV, or with a broken one, it is the Worker from before', async () => {
	const rig = fakeRig();
	rig.off = true;
	const broken = { get: () => Promise.reject(new Error('KV GET failed: 429')) };
	for (const kv of [null, broken]) {
		const e = await edge(rig, kv);
		await e.cron();
		assert.match(await (await e.browse('/')).text(), /Back soon/);
	}
});
