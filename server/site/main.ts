/**
 * The site under Node, self-hosted on the rig (~/nixos/modules/rig/website.nix).
 *
 * `npm run build` builds the SvelteKit app with adapter-node into build/ and bundles this file
 * next to it as build/server.mjs. This entry opens the databases and the file bucket
 * (src/lib/server/platform.ts; migrations run here, so a bad one stops the start), runs the
 * nightly maintenance at 09:17 UTC, and decides who may connect (`admit` below).
 *
 * Environment: PECKHAMR_DATA (the rig sets /var/lib/peckhamr), PORT (3000), HOST (127.0.0.1),
 * ORIGIN_SECRET, plus adapter-node's PROTOCOL_HEADER / BODY_SIZE_LIMIT.
 *
 * Who may connect: requests through Cloudflare (they carry cf-ray) must come from the edge
 * Worker (ops/edge), which proves itself with X-Origin-Auth = ORIGIN_SECRET and passes the
 * visitor's host, IP and Cloudflare geo data along. Anything else through Cloudflare, e.g.
 * someone opening origin.peckhamr.com directly, gets a redirect to peckhamr.com. Requests that
 * don't come through Cloudflare (the Tailscale test address) are served as they are.
 * Run adapter-node with HOST_HEADER=x-peckhamr-host and ADDRESS_HEADER=x-peckhamr-client-ip.
 */
import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { runMaintenance } from '../../src/lib/server/maintenance.ts';
import { dataDir, getBucket, getDb, openAll, shutdown as closePlatform } from '../../src/lib/server/platform.ts';

const log = (msg: string) => console.log(`[peckhamr] ${msg}`);

openAll();

function scheduleMaintenance() {
	const now = new Date();
	const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 9, 17));
	if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
	setTimeout(async () => {
		try {
			const steps = await runMaintenance({
				AUTH_DB: getDb('auth'),
				DRIVE_DB: getDb('drive'),
				NOTES_DB: getDb('notes'),
				MAGIC_DB: getDb('magic'),
				DRIVE_BUCKET: getBucket()
			} as Parameters<typeof runMaintenance>[0]);
			log(`maintenance: ${JSON.stringify(steps)}`);
		} catch (err) {
			console.error('[peckhamr] maintenance failed:', err);
		}
		scheduleMaintenance();
	}, next.getTime() - now.getTime()).unref();
}
scheduleMaintenance();

// adapter-node's request handler (static files, prerendered pages, then the app).
// @ts-expect-error built by adapter-node next to this file
const { handler } = await import('./handler.js');
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const originSecret = Buffer.from(process.env.ORIGIN_SECRET || '');
const PUBLIC_ORIGIN = process.env.PUBLIC_ORIGIN || 'https://peckhamr.com';
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || '';

/** Decide whether to serve a request, and set the headers adapter-node reads it by. */
function admit(req: IncomingMessage, res: ServerResponse): boolean {
	const h = req.headers;
	const given = Buffer.from(one(h['x-origin-auth']));
	const fromEdge =
		originSecret.length > 0 && given.length === originSecret.length && timingSafeEqual(given, originSecret);
	delete h['x-origin-auth'];
	if (!fromEdge) {
		if (h['cf-ray']) {
			// Through Cloudflare but not via the edge Worker: send people to the real site.
			res.statusCode = 308;
			res.setHeader('Location', new URL(req.url || '/', PUBLIC_ORIGIN).href);
			res.end();
			return false;
		}
		// Local or tailnet: trust nothing a client could set; use the connection itself.
		h['x-peckhamr-host'] = one(h['x-forwarded-host']) || one(h.host);
		h['x-peckhamr-client-ip'] =
			one(h['x-forwarded-for']).split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
		delete h['x-peckhamr-cf'];
	}
	// Lets the edge Worker tell this site's own errors from Cloudflare's "origin down" pages.
	res.setHeader('x-peckhamr-origin', '1');
	return true;
}

const server = createServer((req, res) => {
	if (!admit(req, res)) return;
	handler(req, res, () => {
		res.statusCode = 404;
		res.end('Not found');
	});
});
server.listen(port, host, () => log(`listening on http://${host}:${port}, data in ${dataDir()}`));

async function shutdown(signal: string) {
	log(`${signal}: shutting down`);
	server.close();
	const waited = await closePlatform();
	if (waited) log(`waited for ${waited} background task(s)`);
	process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
