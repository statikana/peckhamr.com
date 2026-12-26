/**
 * /magic is another program: the Rust server from the magic-web repo, on this machine. This passes
 * requests and the game's socket on to it. Magic signs its players in itself, by name. For a few weeks
 * this still says who is signed in here, so they keep their decks (magic-web, site_bridge.rs).
 */
import { request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Player } from '../../src/lib/server/auth/players.ts';

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || '';
/** Only between two connections, never passed on. */
const HOP = ['connection', 'keep-alive', 'proxy-connection', 'te', 'trailer', 'transfer-encoding'];

export function forMagic(url: string | undefined): boolean {
	const path = (url ?? '').split('?')[0];
	return path === '/magic' || path.startsWith('/magic/');
}

export function magicProxy(base: string, secret: string, playerOf: (req: Request) => Promise<Player | null>) {
	const to = new URL(base);

	async function headersFor(req: IncomingMessage): Promise<OutgoingHttpHeaders> {
		const out: OutgoingHttpHeaders = {};
		for (const [k, v] of Object.entries(req.headers)) if (!HOP.includes(k) && !k.startsWith('x-')) out[k] = v;
		// A socket can't send headers of its own, so guests' tokens come in its address.
		const token = one(req.headers['x-magic-session']) || new URL(req.url ?? '/', to).searchParams.get('token') || '';
		const who = new Headers();
		for (const k of ['cookie', 'authorization']) if (req.headers[k]) who.set(k, one(req.headers[k]));
		if (token) who.set('x-magic-session', token);
		const player = await playerOf(new Request('http://localhost/magic', { headers: who }));
		delete out.cookie;
		delete out.authorization;
		out['x-magic-proxy-secret'] = secret;
		// Magic checks for itself which page a request came from, and how often strangers sign in.
		for (const k of ['x-peckhamr-host', 'x-peckhamr-client-ip', 'x-forwarded-proto']) if (req.headers[k]) out[k] = one(req.headers[k]);
		// Its own cookie goes along, the site's never does.
		const mine = /(?:^|;\s*)(magic_player=[^;]*)/.exec(one(req.headers.cookie))?.[1];
		if (mine) out.cookie = mine;
		if (player) out['x-peckhamr-user'] = encodeURIComponent(JSON.stringify({ id: player.id, username: player.username, provider: player.isGuest ? 'guest' : player.provider, avatarUrl: player.avatarUrl }));
		return out;
	}
	const send = (req: IncomingMessage, headers: OutgoingHttpHeaders) => httpRequest({ host: to.hostname, port: to.port, method: req.method, path: req.url, headers });

	return {
		async request(req: IncomingMessage, res: ServerResponse): Promise<void> {
			const fail = () => {
				if (res.headersSent) return void res.destroy();
				res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
				res.end(JSON.stringify({ ok: false, error: 'Magic is restarting. Try again in a moment.' }));
			};
			try {
				const up = send(req, await headersFor(req));
				up.on('response', (answer) => {
					for (const [k, v] of Object.entries(answer.headers)) if (v !== undefined && !HOP.includes(k)) res.setHeader(k, v);
					res.writeHead(answer.statusCode ?? 502);
					answer.pipe(res);
				});
				up.on('error', fail);
				res.on('close', () => up.destroy());
				req.pipe(up);
			} catch (err) {
				console.error('[magic]', err);
				fail();
			}
		},

		/** The game's socket. Once both sides agree, bytes just go back and forth. */
		async upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, host: string): Promise<void> {
			socket.on('error', () => socket.destroy());
			const refuse = (line: string) => socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
			// Browsers send a page's cookies along with a socket from any site, but say which site it was.
			const origin = one(req.headers.origin);
			if (origin && URL.parse(origin)?.host !== host) return void refuse('403 Forbidden');
			try {
				const headers = await headersFor(req);
				const up = send(req, { ...headers, connection: 'Upgrade', upgrade: 'websocket' });
				up.on('error', () => refuse('503 Service Unavailable'));
				up.on('response', (answer) => refuse(`${answer.statusCode} ${answer.statusMessage}`));
				up.on('upgrade', (answer, server, first) => {
					const lines = Object.entries(answer.headers).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((x) => `${k}: ${x}`));
					socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join('\r\n')}\r\n\r\n`);
					if (first.length) socket.write(first);
					if (head.length) server.write(head);
					server.on('error', () => socket.destroy());
					server.on('close', () => socket.destroy());
					socket.on('close', () => server.destroy());
					server.pipe(socket).pipe(server);
				});
				up.end();
			} catch (err) {
				console.error('[magic]', err);
				refuse('503 Service Unavailable');
			}
		}
	};
}
