/**
 * The whole site under Node (self-hosted on the rig), in place of the Cloudflare Worker.
 *
 * `npm run build:node` builds the SvelteKit app with adapter-node into build/ and bundles this
 * file next to it as build/server.mjs. It gives every request the same `platform` the Worker
 * gets (src/hooks.server.ts picks it up from globalThis):
 *   AUTH_DB, DRIVE_DB, NOTES_DB, MAGIC_DB  SQLite files (sqliteD1), migrated on start
 *   DRIVE_BUCKET                           files on disk (src/lib/server/node/fsBucket.ts)
 *   ASSETS                                 the built static files (course data)
 *   everything in the environment          secrets and vars, as on the Worker
 * and runs the nightly maintenance (the Worker's cron) at 09:17 UTC.
 *
 * Environment: PECKHAMR_DATA (default /var/lib/peckhamr), PORT (3000), HOST (127.0.0.1), plus
 * adapter-node's ORIGIN / PROTOCOL_HEADER / HOST_HEADER / ADDRESS_HEADER / BODY_SIZE_LIMIT.
 */
import { mkdirSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runMaintenance } from '../../src/lib/server/maintenance.ts';
import { FsBucket } from '../../src/lib/server/node/fsBucket.ts';
import { applyMigrations, createSqliteD1 } from '../../src/lib/server/sqliteD1.ts';
import type { MigrationDomain } from '../../src/lib/server/migrations.generated.ts';

const here = dirname(fileURLToPath(import.meta.url));
const dataDir = resolve(process.env.PECKHAMR_DATA || '/var/lib/peckhamr');
const clientDir = join(here, 'client');
const log = (msg: string) => console.log(`[peckhamr] ${msg}`);

mkdirSync(join(dataDir, 'db'), { recursive: true });

const databases: Record<string, MigrationDomain> = {
	AUTH_DB: 'auth',
	DRIVE_DB: 'drive',
	NOTES_DB: 'notes',
	MAGIC_DB: 'magic'
};
const env: Record<string, unknown> = {};
for (const [k, v] of Object.entries(process.env)) if (typeof v === 'string') env[k] = v;
for (const [binding, domain] of Object.entries(databases)) {
	const db = createSqliteD1(join(dataDir, 'db', `${domain}.sqlite`));
	const ran = applyMigrations(db, domain);
	if (ran.length) log(`${domain}: applied ${ran.join(', ')}`);
	env[binding] = db;
}
const bucket = new FsBucket(join(dataDir, 'files'));
env.DRIVE_BUCKET = bucket;

const MIME: Record<string, string> = {
	'.json': 'application/json',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.html': 'text/html',
	'.svg': 'image/svg+xml',
	'.txt': 'text/plain'
};
env.ASSETS = {
	async fetch(input: Request | string | URL): Promise<Response> {
		const url = new URL(input instanceof Request ? input.url : String(input));
		const rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
		const file = join(clientDir, rel);
		if (!file.startsWith(clientDir + '/')) return new Response('Not found', { status: 404 });
		try {
			if (!(await stat(file)).isFile()) throw new Error('not a file');
			return new Response(await readFile(file), {
				headers: { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' }
			});
		} catch {
			return new Response('Not found', { status: 404 });
		}
	}
};

const pending = new Set<Promise<unknown>>();
const ctx = {
	waitUntil(p: Promise<unknown>) {
		const tracked = Promise.resolve(p)
			.catch((err) => console.error('[peckhamr] background task failed:', err))
			.finally(() => pending.delete(tracked));
		pending.add(tracked);
	},
	passThroughOnException() {}
};
(globalThis as { __peckhamrPlatform?: unknown }).__peckhamrPlatform = { env, ctx };

// The Worker's cron (wrangler.toml: "17 9 * * *").
function scheduleMaintenance() {
	const now = new Date();
	const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 9, 17));
	if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
	setTimeout(async () => {
		try {
			const steps = await runMaintenance(env as Parameters<typeof runMaintenance>[0]);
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
const server = createServer((req, res) =>
	handler(req, res, () => {
		res.statusCode = 404;
		res.end('Not found');
	})
);
server.listen(port, host, () => log(`listening on http://${host}:${port}, data in ${dataDir}`));

async function shutdown(signal: string) {
	log(`${signal}: finishing ${pending.size} background task(s)`);
	server.close();
	await Promise.race([Promise.allSettled([...pending]), new Promise((r) => setTimeout(r, 10_000))]);
	for (const binding of Object.keys(databases)) (env[binding] as { close(): void }).close();
	bucket.close();
	process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
