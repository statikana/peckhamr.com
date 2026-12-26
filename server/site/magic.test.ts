import assert from 'node:assert/strict';
import { createServer, request, type IncomingMessage } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import test from 'node:test';
import type { Player } from '../../src/lib/server/auth/players.ts';
import { forMagic, magicProxy } from './magic.ts';

test('the site keeps sign-in, Magic gets the rest of /magic', () => {
	for (const u of ['/magic', '/magic/', '/magic/ws?code=A', '/magic/api/lobby', '/magic/api/authors']) assert.ok(forMagic(u), u);
	for (const u of ['/magic/api/auth', '/magic/api/auth/?action=me', '/magical', '/', '/cosmo']) assert.ok(!forMagic(u), u);
});

test('passes requests and sockets on, with the player’s name and without their cookies', async (t) => {
	const seen: IncomingMessage['headers'][] = [];
	const game = createServer((req, res) => {
		seen.push(req.headers);
		let body = '';
		req.on('data', (d) => (body += d)).on('end', () => res.writeHead(201, { 'Content-Type': 'application/json' }).end(JSON.stringify({ path: req.url, body })));
	});
	game.on('upgrade', (req, socket) => {
		seen.push(req.headers);
		socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\nhello');
		socket.on('data', (d) => socket.write(`echo ${d}`));
	});
	const start = async (s: ReturnType<typeof createServer>) => {
		const open = new Set<Socket>();
		s.on('connection', (c) => open.add(c));
		await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
		t.after(() => (open.forEach((c) => c.destroy()), s.close()));
		return (s.address() as AddressInfo).port;
	};
	const proxy = magicProxy(`http://127.0.0.1:${await start(game)}`, 'shh', async (r) =>
		r.headers.get('cookie') === 'peckhamr_session=me' || r.headers.get('x-magic-session') === 'guesttoken'
			? ({ id: 'usr_1', username: 'Zoë', provider: 'google', isGuest: r.headers.has('x-magic-session'), avatarUrl: '' } as unknown as Player)
			: null
	);
	const site = createServer((req, res) => void proxy.request(req, res));
	site.on('upgrade', (req, socket, head) => void proxy.upgrade(req, socket, head, 'peckhamr.com'));
	const port = await start(site);
	const nameIn = (h: IncomingMessage['headers']) => h['x-peckhamr-user'] && JSON.parse(decodeURIComponent(String(h['x-peckhamr-user'])));

	const res = await fetch(`http://127.0.0.1:${port}/magic/api/lobby?x=1`, { method: 'POST', body: '{"a":1}', headers: { Cookie: 'peckhamr_session=me', 'X-Peckhamr-User': 'forged', 'X-Magic-Proxy-Secret': 'forged' } });
	assert.deepEqual([res.status, await res.json()], [201, { path: '/magic/api/lobby?x=1', body: '{"a":1}' }]);
	assert.deepEqual([nameIn(seen[0]).username, nameIn(seen[0]).provider, seen[0]['x-magic-proxy-secret'], seen[0].cookie], ['Zoë', 'google', 'shh', undefined]);
	await fetch(`http://127.0.0.1:${port}/magic/`, { headers: { 'X-Peckhamr-User': 'forged', 'X-Peckhamr-Host': 'peckhamr.com', Cookie: 'peckhamr_session=other; magic_player=abc; x=1' } });
	assert.equal(seen[1]['x-peckhamr-user'], undefined, 'nobody can name themselves');
	assert.deepEqual([seen[1].cookie, seen[1]['x-peckhamr-host']], ['magic_player=abc', 'peckhamr.com'], 'only its own cookie goes along');

	const dial = (path: string, origin: string) =>
		new Promise<string>((resolve) => {
			const r = request({ port, host: '127.0.0.1', path, headers: { Connection: 'Upgrade', Upgrade: 'websocket', Origin: origin } });
			r.on('response', (x) => resolve(String(x.statusCode)));
			r.on('upgrade', (_x, socket, head) => {
				let got = String(head);
				socket.on('data', (d) => (got += d));
				setTimeout(() => socket.write('ping'), 20);
				setTimeout(() => (socket.destroy(), resolve(got)), 120);
			});
			r.end();
		});
	assert.equal(await dial('/magic/ws?code=A&token=guesttoken', 'https://peckhamr.com'), 'helloecho ping');
	assert.equal(nameIn(seen[2]).provider, 'guest');
	assert.equal(await dial('/magic/ws?code=A', 'https://evil.example'), '403');
});
