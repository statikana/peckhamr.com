import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHandle, handle, OFFLINE_ERROR_MESSAGE } from './hooks.server.ts';
import { APPS } from './lib/apps.ts';
import { GET as cloudflareHealthzGet } from './routes/magic/api/healthz/+server.ts';
import { createSqliteD1 } from './lib/server/sqliteD1.ts';
import { createGuestUserAndSession } from './lib/server/auth.ts';
import { decodeProxyUser, encodeProxyUser } from './lib/magic/proxyIdentity.ts';

interface MakeEventOpts {
	method?: string;
	routeId?: string | null;
	headers?: Record<string, string>;
	body?: BodyInit | null;
	env?: Record<string, unknown>;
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
		platform: opts.env ? { env: opts.env } : undefined
	} as any;
}

describe('renamed app paths', () => {
	it('sends /media (and anything under it) to /studio, keeping path and query', async () => {
		const cases: Array<[string, string, string, number]> = [
			['https://peckhamr.com/media', 'GET', '/studio', 301],
			['https://peckhamr.com/media/', 'GET', '/studio/', 301],
			['https://peckhamr.com/media/?cosmo=fil_1&folder=fld_2', 'GET', '/studio/?cosmo=fil_1&folder=fld_2', 301],
			['https://peckhamr.com/media/x/y', 'POST', '/studio/x/y', 308]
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

describe('Worker Magic API proxy (Part 3)', () => {
	it('falls through to SvelteKit resolve when MAGIC_MODE is cloudflare, unset, or unknown', async () => {
		for (const mode of [undefined, '', 'cloudflare', 'unknown-mode']) {
			let resolved = false;
			let fetchCalled = false;
			const customHandle = createHandle({
				fetchImpl: async () => {
					fetchCalled = true;
					return new Response('unexpected');
				}
			});

			const res = await customHandle({
				event: makeEvent('https://peckhamr.com/magic/api/lobby?code=POD123', {
					method: 'GET',
					routeId: '/magic/api/lobby',
					env: mode === undefined ? {} : { MAGIC_MODE: mode }
				}),
				resolve: async () => {
					resolved = true;
					return new Response(JSON.stringify({ ok: true, from: 'worker' }), { status: 200 });
				}
			});

			assert.equal(resolved, true);
			assert.equal(fetchCalled, false);
			assert.equal(res.status, 200);
			assert.deepEqual(await res.json(), { ok: true, from: 'worker' });
		}
	});

	it('returns 503 configuration error when MAGIC_MODE=homelab lacks MAGIC_BACKEND_URL or MAGIC_PROXY_SECRET', async () => {
		const loggedErrors: string[] = [];
		const customHandle = createHandle({
			errorLogger: (msg) => loggedErrors.push(msg),
			fetchImpl: async () => {
				throw new Error('fetch must not be called on config error');
			}
		});

		const noUrlRes = await customHandle({
			event: makeEvent('https://peckhamr.com/magic/api/lobby', {
				method: 'GET',
				routeId: '/magic/api/lobby',
				env: { MAGIC_MODE: 'homelab', MAGIC_PROXY_SECRET: 'sec' }
			}),
			resolve: async () => new Response('must not fall back to worker')
		});
		assert.equal(noUrlRes.status, 503);
		const noUrlBody = (await noUrlRes.json()) as { ok: boolean; error: string };
		assert.equal(noUrlBody.ok, false);
		assert.match(noUrlBody.error, /MAGIC_BACKEND_URL/);

		const noSecretRes = await customHandle({
			event: makeEvent('https://peckhamr.com/magic/api/lobby', {
				method: 'GET',
				routeId: '/magic/api/lobby',
				env: { MAGIC_MODE: 'homelab', MAGIC_BACKEND_URL: 'https://magic-backend.peckhamr.com' }
			}),
			resolve: async () => new Response('must not fall back to worker')
		});
		assert.equal(noSecretRes.status, 503);
		const noSecretBody = (await noSecretRes.json()) as { ok: boolean; error: string };
		assert.equal(noSecretBody.ok, false);
		assert.match(noSecretBody.error, /MAGIC_PROXY_SECRET/);
		assert.equal(loggedErrors.length, 2);
	});

	it('forwards headers, secret, stripped hop-by-hop headers, streamed body (no JSON parse), and multiple Set-Cookie headers', async () => {
		let capturedUrl = '';
		let capturedInit: RequestInit | undefined;
		let capturedRawBody = '';

		const customHandle = createHandle({
			fetchImpl: async (input, init) => {
				capturedUrl = String(input);
				capturedInit = init;
				if (init?.body) {
					capturedRawBody = await new Response(init.body as BodyInit).text();
				}
				const upstreamHeaders = new Headers({ 'Content-Type': 'application/json' });
				upstreamHeaders.append(
					'Set-Cookie',
					'magic_oauth_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'
				);
				upstreamHeaders.append(
					'Set-Cookie',
					'magic_session=tok_abc; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000'
				);
				return new Response(JSON.stringify({ ok: true, proxied: true }), {
					status: 200,
					headers: upstreamHeaders
				});
			}
		});

		// Pass non-JSON bytes in a stream to prove the proxy never buffers/JSON-parses the body (3.6)
		const rawPayload = '<<<RAW-NON-JSON-STREAM-PAYLOAD>>>';
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new TextEncoder().encode(rawPayload));
				controller.close();
			}
		});

		const event = makeEvent('https://peckhamr.com/magic/api/lobby?code=POD999', {
			method: 'POST',
			routeId: '/magic/api/lobby',
			body: stream,
			headers: {
				'Content-Type': 'application/octet-stream',
				Cookie: 'magic_session=existing_tok',
				'CF-Connecting-IP': '203.0.113.42',
				Connection: 'keep-alive, x-custom-hop',
				'Keep-Alive': 'timeout=5',
				'X-Custom-Hop': 'should-be-stripped'
			},
			env: {
				MAGIC_MODE: 'homelab',
				MAGIC_BACKEND_URL: 'https://magic-backend.peckhamr.com/',
				MAGIC_PROXY_SECRET: 'super-secret-xyz'
			}
		});

		const res = await customHandle({
			event,
			resolve: async () => new Response('should not resolve locally')
		});

		assert.equal(capturedUrl, 'https://magic-backend.peckhamr.com/magic/api/lobby?code=POD999');
		assert.equal(capturedInit?.method, 'POST');
		assert.equal(capturedInit?.redirect, 'manual');
		assert.equal(capturedRawBody, rawPayload);

		const sentHeaders = new Headers(capturedInit?.headers);
		assert.equal(sentHeaders.get('x-magic-proxy-secret'), 'super-secret-xyz');
		assert.equal(sentHeaders.get('x-forwarded-host'), 'peckhamr.com');
		assert.equal(sentHeaders.get('x-forwarded-proto'), 'https');
		assert.equal(sentHeaders.get('x-forwarded-for'), '203.0.113.42');
		assert.equal(sentHeaders.get('cookie'), 'magic_session=existing_tok');
		assert.equal(sentHeaders.get('connection'), null);
		assert.equal(sentHeaders.get('keep-alive'), null);
		assert.equal(sentHeaders.get('x-custom-hop'), null);

		assert.equal(res.status, 200);
		assert.deepEqual(res.headers.getSetCookie(), [
			'magic_oauth_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
			'magic_session=tok_abc; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000'
		]);
		assert.deepEqual(await res.json(), { ok: true, proxied: true });
	});

	it('keeps /magic/api/auth on the Worker in homelab mode', async () => {
		let fetchCalled = false;
		let resolved = false;
		const customHandle = createHandle({
			fetchImpl: async () => {
				fetchCalled = true;
				return new Response('unexpected');
			}
		});

		await customHandle({
			event: makeEvent('https://peckhamr.com/magic/api/auth?action=login&provider=google', {
				method: 'GET',
				routeId: '/magic/api/auth',
				env: {
					MAGIC_MODE: 'homelab',
					MAGIC_BACKEND_URL: 'https://magic-backend.peckhamr.com',
					MAGIC_PROXY_SECRET: 'sec'
				}
			}),
			resolve: async () => {
				resolved = true;
				return new Response(null, { status: 302 });
			}
		});

		assert.equal(resolved, true);
		assert.equal(fetchCalled, false);
	});

	it('forwards the AUTH_DB-resolved user as X-Magic-User and strips client-forged identity', async () => {
		const db = createSqliteD1(':memory:', { migrate: ['auth'] });
		try {
			const { user, token } = await createGuestUserAndSession(db, 'RealPlayer');
			const forged = encodeProxyUser({
				id: 'usr_admin',
				provider: 'google',
				providerId: 'x',
				email: '',
				username: 'Forged',
				avatarUrl: '',
				stats: { gamesPlayed: 0, wins: 0 },
				createdAt: 0,
				lastLoginAt: 0
			});
			const seen: Array<string | null> = [];
			const customHandle = createHandle({
				fetchImpl: async (_input, init) => {
					seen.push(new Headers(init?.headers).get('x-magic-user'));
					return new Response('{"ok":true}', { status: 200 });
				}
			});
			const env = {
				MAGIC_MODE: 'homelab',
				MAGIC_BACKEND_URL: 'https://magic-backend.peckhamr.com',
				MAGIC_PROXY_SECRET: 'sec',
				AUTH_DB: db
			};

			// Signed-in caller who also tries to forge an identity -> real user forwarded
			await customHandle({
				event: makeEvent('https://peckhamr.com/magic/api/decks', {
					method: 'GET',
					routeId: '/magic/api/decks',
					headers: { Cookie: `peckhamr_session=${token}`, 'X-Magic-User': forged },
					env
				}),
				resolve: async () => new Response('should not resolve')
			});
			// Anonymous caller forging an identity -> header removed entirely
			await customHandle({
				event: makeEvent('https://peckhamr.com/magic/api/decks', {
					method: 'GET',
					routeId: '/magic/api/decks',
					headers: { 'X-Magic-User': forged },
					env
				}),
				resolve: async () => new Response('should not resolve')
			});

			assert.equal(decodeProxyUser(seen[0])?.id, user.id);
			assert.equal(seen[1], null);
		} finally {
			db.close();
		}
	});

	it('creates guest sessions on the Worker for anonymous lobby joins and returns token + cookies', async () => {
		const db = createSqliteD1(':memory:', { migrate: ['auth'] });
		try {
			let forwardedBody = '';
			let forwardedUser: string | null = null;
			const customHandle = createHandle({
				fetchImpl: async (_input, init) => {
					forwardedBody = String(init?.body);
					forwardedUser = new Headers(init?.headers).get('x-magic-user');
					return new Response(JSON.stringify({ ok: true, lobby: { code: 'POD123' } }), {
						status: 200,
						headers: { 'Content-Type': 'application/json' }
					});
				}
			});
			const body = JSON.stringify({ action: 'join', code: 'POD123', guestName: '  Wanderer  ' });
			const res = await customHandle({
				event: makeEvent('https://peckhamr.com/magic/api/lobby', {
					method: 'POST',
					routeId: '/magic/api/lobby',
					body,
					env: {
						MAGIC_MODE: 'homelab',
						MAGIC_BACKEND_URL: 'https://magic-backend.peckhamr.com',
						MAGIC_PROXY_SECRET: 'sec',
						AUTH_DB: db
					}
				}),
				resolve: async () => new Response('should not resolve')
			});

			assert.equal(forwardedBody, body, 'buffered body must be forwarded unchanged');
			const guest = decodeProxyUser(forwardedUser);
			assert.equal(guest?.username, 'Wanderer');
			assert.equal(guest?.isGuest, true);

			const json = (await res.json()) as { ok: boolean; token?: string };
			assert.equal(json.ok, true);
			assert.ok(json.token, 'token must be added for X-Magic-Session clients');
			const cookies = res.headers.getSetCookie();
			assert.ok(cookies.some((c) => c.startsWith(`magic_session=${encodeURIComponent(json.token!)}`)));
			assert.ok(cookies.some((c) => c.startsWith('peckhamr_session=')));

			const session = await db
				.prepare('SELECT user_id FROM sessions WHERE token = ?')
				.bind(json.token!)
				.first<{ user_id: string }>();
			assert.equal(session?.user_id, guest?.id, 'guest session must live in Worker AUTH_DB');
		} finally {
			db.close();
		}
	});

	it('returns 503 offline JSON when backend times out or fails without falling back to Worker', async () => {
		let resolved = false;
		const customHandle = createHandle({
			timeoutMs: 20,
			errorLogger: () => {},
			fetchImpl: async (_input, init) => {
				// AbortSignal.timeout() uses an unref'd timer in Node, so hold the
				// event loop open until it fires or the test runner cancels the test.
				const keepAlive = setInterval(() => {}, 1_000);
				await new Promise((_resolve, reject) => {
					init?.signal?.addEventListener('abort', () => {
						clearInterval(keepAlive);
						reject(init.signal?.reason);
					});
				}).finally(() => clearInterval(keepAlive));
				return new Response('unreachable');
			}
		});

		const res = await customHandle({
			event: makeEvent('https://peckhamr.com/magic/api/lobby?code=ABC123', {
				method: 'GET',
				routeId: '/magic/api/lobby',
				env: {
					MAGIC_MODE: 'homelab',
					MAGIC_BACKEND_URL: 'https://magic-backend.peckhamr.com',
					MAGIC_PROXY_SECRET: 'sec'
				}
			}),
			resolve: async () => {
				resolved = true;
				return new Response('must not fall back');
			}
		});

		assert.equal(resolved, false);
		assert.equal(res.status, 503);
		assert.deepEqual(await res.json(), {
			ok: false,
			error: OFFLINE_ERROR_MESSAGE
		});
	});

	it('turns Cloudflare tunnel error pages into the offline 503 but passes backend JSON errors through', async () => {
		const env = {
			MAGIC_MODE: 'homelab',
			MAGIC_BACKEND_URL: 'https://magic-backend.peckhamr.com',
			MAGIC_PROXY_SECRET: 'sec'
		};
		const run = (upstream: Response) =>
			createHandle({ errorLogger: () => {}, fetchImpl: async () => upstream })({
				event: makeEvent('https://peckhamr.com/magic/api/lobby?code=ABC123', {
					method: 'GET',
					routeId: '/magic/api/lobby',
					env
				}),
				resolve: async () => new Response('must not fall back')
			});

		for (const status of [502, 530]) {
			const res = await run(
				new Response('<html>Error 1033</html>', {
					status,
					headers: { 'content-type': 'text/html; charset=UTF-8' }
				})
			);
			assert.equal(res.status, 503);
			assert.deepEqual(await res.json(), { ok: false, error: OFFLINE_ERROR_MESSAGE });
		}

		const backendErr = await run(
			new Response(JSON.stringify({ ok: false, error: 'engine exploded' }), {
				status: 500,
				headers: { 'content-type': 'application/json' }
			})
		);
		assert.equal(backendErr.status, 500);
		assert.deepEqual(await backendErr.json(), { ok: false, error: 'engine exploded' });

		const notFound = await run(new Response('nope', { status: 404 }));
		assert.equal(notFound.status, 404);
	});

	it('/magic/api/healthz reports cloudflare mode in Worker and homelab mode via proxy', async () => {
		// 1. cloudflare mode -> Worker route answers with mode: 'cloudflare'
		const db = createSqliteD1(':memory:', { migrate: ['magic', 'auth'] });
		try {
			const cfRes = await cloudflareHealthzGet({
				platform: { env: { MAGIC_DB: db, AUTH_DB: db } }
			} as any);
			assert.equal(cfRes.status, 200);
			const cfJson = (await cfRes.json()) as {
				ok: boolean;
				mode: string;
				version: number;
				dbOk: boolean;
			};
			assert.equal(cfJson.ok, true);
			assert.equal(cfJson.mode, 'cloudflare');
			assert.equal(cfJson.dbOk, true);
		} finally {
			db.close();
		}

		// 2. homelab mode -> handle proxies /magic/api/healthz to backend which answers mode: 'homelab'
		const customHandle = createHandle({
			fetchImpl: async (input) => {
				assert.equal(String(input), 'https://magic-backend.peckhamr.com/magic/api/healthz');
				return new Response(
					JSON.stringify({ ok: true, mode: 'homelab', version: 2, uptimeSec: 12, dbOk: true }),
					{ status: 200, headers: { 'Content-Type': 'application/json' } }
				);
			}
		});

		const hlRes = await customHandle({
			event: makeEvent('https://peckhamr.com/magic/api/healthz', {
				method: 'GET',
				routeId: '/magic/api/healthz',
				env: {
					MAGIC_MODE: 'homelab',
					MAGIC_BACKEND_URL: 'https://magic-backend.peckhamr.com',
					MAGIC_PROXY_SECRET: 'sec'
				}
			}),
			resolve: async () => new Response('should not resolve locally')
		});
		assert.equal(hlRes.status, 200);
		const hlJson = (await hlRes.json()) as { mode: string; ok: boolean };
		assert.equal(hlJson.ok, true);
		assert.equal(hlJson.mode, 'homelab');
	});
});
