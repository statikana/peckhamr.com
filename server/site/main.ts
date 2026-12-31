/**
 * The site under Node, self-hosted on the rig (~/nixos/modules/rig/site/website.nix).
 *
 * `npm run build` builds the SvelteKit app with adapter-node into build/ and bundles this file
 * next to it as build/server.mjs. This entry opens the databases and the file bucket
 * (src/lib/server/platform/platform.ts; migrations run here, so a bad one stops the start), runs the
 * nightly maintenance at 09:17 UTC, follows the vault for the class notes (VAULT_ROOT), checks for problems every minute (RIG_ALERTS=1), and decides who may connect (`admit` below).
 *
 * Environment: PECKHAMR_DATA (the rig sets /var/lib/peckhamr), COSMO_ROOT (/srv/cosmo), PORT (3000; on the rig 3003, behind the front door: ~/nixos/modules/rig/site/front-door.nix), HOST (127.0.0.1),
 * ORIGIN_SECRET, plus adapter-node's PROTOCOL_HEADER / BODY_SIZE_LIMIT. TAILNET_PORT opens a second
 * port on localhost for `tailscale serve` alone: whatever arrives there came over Tailscale, and
 * only such requests may open the rig's files. There Tailscale also says who it is, so nobody signs in
 * (src/lib/server/auth/door.ts). TAILNET_OWNER_FILE names the account, RIG_TAILNET_URL the address.
 *
 * On the rig it runs twice, from the same build:
 *   - the private one has everything, and answers /cosmo, /status, the APIs, and anyone with a
 *     sign-in. With PUBLISH_TO it keeps a folder of what's published (src/lib/server/public/publish.ts).
 *   - the public one (SITE_ROLE=public) answers everybody else. It gets that folder as its COSMO_ROOT and
 *     VAULT_ROOT, a data folder of its own, and no secrets. It only reads.
 * The front door decides who gets which. Without SITE_ROLE, as in local dev, one does it all.
 *
 * MAGIC_URL and MAGIC_PROXY_SECRET: where Magic's own service listens (magic.ts here).
 *
 * Who may connect: requests through Cloudflare (they carry cf-ray) must come from the edge
 * Worker (ops/edge), which proves itself with X-Origin-Auth = ORIGIN_SECRET and passes the
 * visitor's host, IP and Cloudflare geo data along. Anything else through Cloudflare, e.g.
 * someone opening origin.peckhamr.com directly, gets a redirect to peckhamr.com. Requests that
 * don't come through Cloudflare (Tailscale, this machine) are served as they are.
 * Run adapter-node with HOST_HEADER=x-peckhamr-host and ADDRESS_HEADER=x-peckhamr-client-ip.
 */
import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { checkAlerts } from '../../src/lib/server/status/alerts.ts';
import { runMaintenance } from './maintenance.ts';
import { OWNER_USER_ID } from '../../src/lib/server/auth/owner.ts';
import { playerOf } from '../../src/lib/server/auth/players.ts';
import { cosmoRoot, dataDir, IS_PUBLIC, getBucket, getDb, getNotesIndex, getTree, openAll, shutdown as closePlatform } from '../../src/lib/server/platform/platform.ts';
import { services } from '../../src/lib/server/platform/services.ts';
import { makeWay, tellWhenOver } from '../../src/lib/server/runner/runs.ts';
import { every } from '../../src/lib/server/platform/tasks.ts';
import { readNextPlan } from '../../src/lib/server/notes/dates.ts';
import { readNextTalk } from '../../src/lib/server/notes/examTalk.ts';
import { noteCourses } from '../../src/lib/server/notes/jobs.ts';
import { syncHashes } from '../../src/lib/server/cosmo/duplicates.ts';
import { syncDocuments } from '../../src/lib/server/search/documents.ts';
import { queueReadings } from '../../src/lib/server/search/pages.ts';
import { askForWords, nameByWords } from '../../src/lib/server/inbox/recordings.ts';
import { embedPending } from '../../src/lib/server/search/vectors.ts';
import { noteVersion } from '../../src/lib/server/platform/activity.ts';
import { record } from '../../src/lib/server/status/history.ts';
import { passOnNotices } from '../../src/lib/server/status/notices.ts';
import { readMaintenance, readRig } from '../../src/lib/server/status/status.ts';
import { sendWeekly } from '../../src/lib/server/status/weekly.ts';
import { publish } from '../../src/lib/server/public/publish.ts';
import { forMagic, magicProxy } from './magic.ts';

const log = (msg: string) => console.log(`[peckhamr] ${msg}`);

openAll();
// Cosmo's folder and its index, in step before anyone asks. If the folder's disk is missing this
// throws, and the site doesn't start.
await getTree().sync({ full: true });
void every(60_000, 'Cosmo’s folder', () => getTree().sync());

// Class notes follow the vault. If its folder is missing the site still runs, with what it knew.
await every(10_000, 'Class notes', async () => {
	const n = await getNotesIndex()?.sync();
	if (n) log(`notes: ${n} changed`);
});

if (!IS_PUBLIC) work();

/** All that only the private site does by itself. */
function work() {
	// What search and Ask look through: a little each minute, newest first. Each step by itself, so one
	// that keeps failing doesn't hold up the others.
	const MINUTE = 60_000;
	const publishTo = process.env.PUBLISH_TO;
	if (publishTo) void every(10_000, 'What’s public', async () => {
		const n = await publish(publishTo, getNotesIndex());
		if (n) log(`public: ${n} files changed`);
	});
	void every(MINUTE, 'Reading documents', async () => {
		const { courses } = await noteCourses(services().index);
		const r = await syncDocuments(services().site, services().index, getTree(), courses);
		if (r.indexed || r.removed || r.failed) log(`documents: ${r.indexed} read, ${r.removed} gone, ${r.failed} unreadable${r.left ? `, ${r.left} to go` : ''}`);
	});
	void every(MINUTE, 'Search by meaning', async () => {
		const v = await embedPending(services().index);
		if (v.made) log(`vectors: ${v.made} made${v.left ? `, ${v.left} to go` : ''}`);
	});
	void every(MINUTE, 'Finding copies', () => syncHashes(services().site, services().index, getTree()));
	// Only on the rig: elsewhere there's no model to read them.
	const runnerSecret = process.env.RIG_RUNNER_SECRET;
	if (runnerSecret) void every(MINUTE, 'Pages for the rig to read', () => queueReadings(services(), getBucket(), getTree(), { ownerId: OWNER_USER_ID, runnerSecret }, Date.now()));
	if (runnerSecret) void every(MINUTE, 'Recordings in the Inbox', async () => {
		const [site, tree] = [services().site, getTree()];
		await nameByWords(site, tree, OWNER_USER_ID, Date.now());
		const n = await askForWords({ db: site, bucket: getBucket(), tree, ownerId: OWNER_USER_ID, runnerSecret }, Date.now());
		if (n) log(`inbox: ${n} recordings for the rig to write out`);
	});
	void every(5000, 'Runs and the GPU', async () => {
		await makeWay(services().site, Date.now());
		await tellWhenOver(services().site, OWNER_USER_ID, Date.now());
	});
	void every(MINUTE, 'Exam dates', async () => {
		const { courses } = await noteCourses(services().index);
		const plan = await readNextPlan(services().site, services().index, courses);
		if (plan) log(`dates: read ${plan}`);
	});
	void every(MINUTE, 'What was said about exams', async () => {
		const { courses } = await noteCourses(services().index);
		const { quiet, read } = await readNextTalk(services(), courses);
		if (read) log(`exam talk: ${read.kept} of ${read.given} remarks kept, from ${read.parts} parts of a recording`);
		if (quiet) log(`exam talk: none in ${quiet} recording${quiet === 1 ? '' : 's'}`);
	});

	function scheduleMaintenance() {
		const now = new Date();
		const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 9, 17));
		if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
		setTimeout(async () => {
			try {
				const steps = await runMaintenance(services());
				log(`maintenance: ${JSON.stringify(steps)}`);
			} catch (err) {
				console.error('[peckhamr] maintenance failed:', err);
			}
			scheduleMaintenance();
		}, next.getTime() - now.getTime()).unref();
	}
	scheduleMaintenance();

	// Keep the rig's readings, and tell the owner's phone when something is wrong. Only on the rig: elsewhere there is no report to read.
	if (process.env.RIG_ALERTS === '1') {
		if (process.env.PECKHAMR_VERSION) void noteVersion(getDb('site'), process.env.PECKHAMR_VERSION).catch((err) => console.error('[activity]', err));
		const readings = async () => {
			const now = Date.now();
			const rig = await readRig(now);
			return { now, rig };
		};
		void every(MINUTE, 'The rig’s readings', async () => {
			const { now, rig } = await readings();
			if (rig && !rig.stale) await record(getDb('site'), rig, now);
		});
		void every(MINUTE, 'Alerts', async () => {
			const { now, rig } = await readings();
			const { messages, sent } = await checkAlerts(getDb('site'), rig, await readMaintenance(), now);
			if (sent) log(`alerts sent: ${messages.join(' | ')}`);
		});
		void every(MINUTE, 'Notifications from the rig', async () => {
			const n = await passOnNotices(services().site, OWNER_USER_ID, Date.now());
			if (n) log(`notices sent: ${n}`);
		});
		void every(MINUTE, 'The weekly summary', async () => {
			if (await sendWeekly(getDb('site'), services().files, Date.now())) log('the weekly summary is sent');
		});
	}
}

// adapter-node's request handler (static files, prerendered pages, then the app).
// @ts-expect-error built by adapter-node next to this file
const { handler } = await import('./handler.js');
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const originSecret = Buffer.from(process.env.ORIGIN_SECRET || '');
const PUBLIC_ORIGIN = process.env.PUBLIC_ORIGIN || 'https://peckhamr.com';
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || '';

// Magic runs beside the site. Without MAGIC_URL (local dev, usually) /magic isn't there.
const magic = process.env.MAGIC_URL
	? magicProxy(process.env.MAGIC_URL, process.env.MAGIC_PROXY_SECRET || '', playerOf)
	: null;

/**
 * Decides whether to serve a request, and sets the headers adapter-node reads it by. False: it came
 * through Cloudflare but not via the edge Worker.
 */
function admit(req: IncomingMessage, tailnet: boolean): boolean {
	const h = req.headers;
	delete h['x-peckhamr-via'];
	// The front door has checked it, and there's nothing here to protect: no sign-ins, no secrets.
	if (IS_PUBLIC) {
		h['x-peckhamr-host'] ||= one(h.host);
		h['x-peckhamr-client-ip'] ||= req.socket.remoteAddress || '127.0.0.1';
		return true;
	}
	if (!tailnet) for (const k of Object.keys(h)) if (k.startsWith('tailscale-')) delete h[k]; // only `tailscale serve` may say who it is
	const given = Buffer.from(one(h['x-origin-auth']));
	const fromEdge = originSecret.length > 0 && given.length === originSecret.length && timingSafeEqual(given, originSecret);
	delete h['x-origin-auth'];
	if (fromEdge && !tailnet) h['x-peckhamr-via'] = 'edge';
	else {
		if (h['cf-ray']) return false;
		// Local or tailnet: trust nothing a client could set; use the connection itself.
		h['x-peckhamr-host'] = one(h['x-forwarded-host']) || one(h.host);
		h['x-peckhamr-client-ip'] = one(h['x-forwarded-for']).split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
		delete h['x-peckhamr-cf'];
		if (tailnet) h['x-peckhamr-via'] = 'tailnet'; // unlocks the rig's files (src/lib/server/rig/files.ts)
	}
	return true;
}

const serve = (tailnet: boolean) => {
	const http = createServer((req, res) => {
		if (!admit(req, tailnet)) {
			// Send people to the real site.
			res.writeHead(308, { Location: new URL(req.url || '/', PUBLIC_ORIGIN).href });
			return void res.end();
		}
		// Lets the edge Worker tell this site's own errors from Cloudflare's "origin down" pages.
		res.setHeader('x-peckhamr-origin', '1');
		// What isn't Ryan's alone is at the public address, where its cookies and its services are.
		if (tailnet && /^\/(magic|courses)([/?]|$)/.test(req.url || '')) {
			res.writeHead(302, { Location: PUBLIC_ORIGIN + req.url });
			return void res.end();
		}
		if (magic && forMagic(req.url)) return void magic.request(req, res);
		handler(req, res, () => {
			res.statusCode = 404;
			res.end('Not found');
		});
	});
	http.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
		if (tailnet || !magic || !forMagic(req.url) || !admit(req, tailnet)) return void socket.destroy();
		void magic.upgrade(req, socket, head, one(req.headers['x-peckhamr-host']));
	});
	return http;
};
const server = serve(false);
const tailnetPort = Number(process.env.TAILNET_PORT || 0);
const tailnetServer = tailnetPort ? serve(true) : null;
tailnetServer?.listen(tailnetPort, '127.0.0.1', () => log(`listening on http://127.0.0.1:${tailnetPort} for Tailscale`));
server.listen(port, host, () => log(`listening on http://${host}:${port}, data in ${dataDir()}, Cosmo in ${cosmoRoot()}`));

async function shutdown(signal: string) {
	log(`${signal}: shutting down`);
	server.close();
	tailnetServer?.close();
	const waited = await closePlatform();
	if (waited) log(`waited for ${waited} background task(s)`);
	process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
