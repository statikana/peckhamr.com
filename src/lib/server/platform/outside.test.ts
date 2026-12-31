import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { fetchOutside, OutsideError, publicOnly, type Guard } from './outside.ts';

const why = (p: Promise<unknown>) => p.then(() => 'fine', (err) => (err instanceof OutsideError ? err.why : String(err)));

test('nothing inside is reached, however it’s written', async (t) => {
	let reached = 0;
	const server = http.createServer((_, res) => (reached++, res.end('inside'))).listen(0, '127.0.0.1');
	t.after(() => server.close());
	await new Promise((r) => server.once('listening', r));
	for (const address of [
		'http://127.0.0.1/', 'http://localhost/', 'http://localhost./', 'http://0/', 'http://0x7f.1/', 'http://2130706433/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[fd7a:115c:a1e0::1]/',
		'http://10.0.0.1/', 'http://172.20.1.1/', 'http://192.168.1.1/', 'http://100.64.0.1/', 'http://100.127.255.255/', 'http://169.254.169.254/', 'http://224.0.0.1/', 'http://255.255.255.255/',
		`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, 'http://203.0.114.1:8080/', 'https://a:b@203.0.114.1/', 'ftp://203.0.114.1/', 'file:///etc/passwd', 'data:text/html,x', 'nonsense', ''
	])
		assert.equal(await why(fetchOutside(address)), 'address', address);
	assert.equal(reached, 0);
	for (const address of ['http://203.0.114.1/', 'https://100.128.0.1/', 'https://172.32.0.1/', 'https://example.com/a']) assert.doesNotThrow(() => publicOnly.check(new URL(address)), address);
});

test('redirects, sizes, types and refusals', async (t) => {
	const page = '<html><meta charset="iso-8859-1"><p>cr\u00e8me';
	const seen: http.IncomingHttpHeaders[] = [];
	const server = http
		.createServer((req, res) => {
			seen.push(req.headers);
			const send = (status: number, headers: http.OutgoingHttpHeaders, body: string | Buffer = '') => res.writeHead(status, headers).end(body);
			const html = { 'Content-Type': 'text/html' };
			if (req.url === '/page') return send(200, html, Buffer.from(page, 'latin1'));
			if (req.url === '/moved') return send(302, { Location: '/page', 'Set-Cookie': 'a=b' });
			if (req.url === '/inside') return send(302, { Location: 'http://192.168.1.1/' });
			if (req.url === '/loop') return send(302, { Location: '/loop' });
			if (req.url === '/bomb') return send(200, { ...html, 'Content-Encoding': 'gzip' }, gzipSync(Buffer.alloc(40 * 1024 * 1024, 97)));
			if (req.url === '/broken') return send(200, { ...html, 'Content-Encoding': 'gzip' }, 'not gzip');
			if (req.url === '/pdf') return send(200, { 'Content-Type': 'application/pdf' }, '%PDF');
			if (req.url === '/no') return send(403, html);
			return send(404, html);
		})
		.listen(0, '127.0.0.1');
	t.after(() => server.close());
	await new Promise((r) => server.once('listening', r));
	const { port } = server.address() as AddressInfo;
	// The same guard, only that this one server counts as outside.
	const guard: Guard = {
		check: (url) => (url.port === String(port) ? undefined : publicOnly.check(url)),
		lookup: (_, options, callback) => (options.all ? callback(null, [{ address: '127.0.0.1', family: 4 }]) : callback(null, '127.0.0.1', 4))
	};
	const get = (path: string) => fetchOutside(`http://recipes.example:${port}${path}`, { guard });
	assert.deepEqual(await get('/moved'), { url: `http://recipes.example:${port}/page`, text: page });
	assert.equal((await get('/bomb')).text.length, 5 * 1024 * 1024);
	assert.deepEqual(await Promise.all(['/inside', '/loop', '/broken', '/pdf', '/no', '/gone'].map((p) => why(get(p)))), ['address', 'refused', 'away', 'type', 'refused', 'missing']);
	assert.ok(seen.every((h) => !h.cookie && !h.referer && h['user-agent'] === 'Mozilla/5.0 (compatible; RecipeReader/1.0)'));
});
