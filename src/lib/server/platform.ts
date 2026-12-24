/**
 * The site's runtime resources: the four SQLite databases (migrated when first opened), the
 * file bucket, the static files and background tasks.
 *
 * Data lives in $PECKHAMR_DATA (/var/lib/peckhamr on the rig), else ./.data for local dev:
 *   db/{auth,drive,notes,magic}.sqlite   the databases
 *   files/                               note images, uploads, Studio jobs, nightly dumps
 *   cosmo/                               Cosmo Drive's files, a real folder ($COSMO_ROOT; /srv/cosmo on the rig)
 *
 * One instance per process, kept on globalThis: server/site/main.ts is bundled separately from
 * the SvelteKit app, and both must share the same connections.
 *
 * Code normally reaches these through the accessors in cf.ts (getAuthDb, getDriveBucket,
 * getEnvVar...), which also accept a test-supplied `platform.env`.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CosmoBucket, CosmoTree } from './node/cosmoTree.ts';
import type { FsBucket } from './node/fsBucket.ts';
import { NotesIndex } from './node/notesIndex.ts';
import { OWNER_USER_ID } from './owner.ts';
import { DOMAINS, type MigrationDomain } from './migrations.ts';
import { applyMigrations, createSqliteD1, type SqliteD1Database } from './sqliteD1.ts';

interface Runtime {
	dataDir: string;
	dbs: Partial<Record<MigrationDomain, SqliteD1Database>>;
	bucket?: FsBucket;
	tree?: CosmoTree;
	notes?: NotesIndex | null;
	pending: Set<Promise<unknown>>;
}

const KEY = Symbol.for('peckhamr.platform');

function runtime(): Runtime {
	const g = globalThis as { [KEY]?: Runtime };
	return (g[KEY] ??= {
		dataDir: resolve(process.env.PECKHAMR_DATA || '.data'),
		dbs: {},
		pending: new Set()
	});
}

export function dataDir(): string {
	return runtime().dataDir;
}

/** Open (and migrate, the first time) one of the site's databases. */
export function getDb(domain: MigrationDomain): SqliteD1Database {
	const rt = runtime();
	const open = rt.dbs[domain];
	if (open) return open;
	mkdirSync(join(rt.dataDir, 'db'), { recursive: true });
	const db = createSqliteD1(join(rt.dataDir, 'db', `${domain}.sqlite`));
	const ran = applyMigrations(db, domain);
	if (ran.length) console.log(`[peckhamr] ${domain}: applied ${ran.join(', ')}`);
	rt.dbs[domain] = db;
	return db;
}

/** Open every database now, so a bad migration stops the server at startup. */
export function openAll(): void {
	for (const domain of DOMAINS) getDb(domain);
	getBucket();
}

export function getBucket(): FsBucket {
	const rt = runtime();
	return (rt.bucket ??= new CosmoBucket(join(rt.dataDir, 'files'), cosmoRoot()));
}

export function cosmoRoot(): string {
	return resolve(process.env.COSMO_ROOT || join(runtime().dataDir, 'cosmo'));
}

/** Cosmo's folder, and what keeps the drive database in step with it. */
export function getTree(): CosmoTree {
	const rt = runtime();
	return (rt.tree ??= new CosmoTree(cosmoRoot(), getDb('drive'), getBucket(), OWNER_USER_ID));
}

/** Class notes from the vault's folder, $VAULT_ROOT. Null where there is none (local dev, usually). */
export function getNotesIndex(): NotesIndex | null {
	const rt = runtime();
	const root = process.env.VAULT_ROOT;
	return (rt.notes ??= root ? new NotesIndex(getDb('notes'), resolve(root)) : null);
}

/**
 * Run work after the response is sent, logging failures. (The Worker's ctx.waitUntil; under
 * Node the process stays up, so this only keeps errors from going unhandled.)
 */
export function waitUntil(work: Promise<unknown>): void {
	const { pending } = runtime();
	const tracked: Promise<unknown> = Promise.resolve(work)
		.catch((err) => console.error('[peckhamr] background task failed:', err))
		.finally(() => pending.delete(tracked));
	pending.add(tracked);
}

/** Wait (up to timeoutMs) for background tasks, then close the databases and the bucket. */
export async function shutdown(timeoutMs = 10_000): Promise<number> {
	const rt = runtime();
	const waiting = rt.pending.size;
	await Promise.race([
		Promise.allSettled([...rt.pending]),
		new Promise((r) => setTimeout(r, timeoutMs))
	]);
	for (const db of Object.values(rt.dbs)) db?.close();
	rt.bucket?.close();
	rt.dbs = {};
	rt.bucket = undefined;
	rt.tree = undefined;
	return waiting;
}

/**
 * The site's static files (static/ in the repo, build/client/ in a production build), for
 * server code that reads data files such as courses-data/*.json.
 */
export function staticDir(): string {
	if (process.env.PECKHAMR_STATIC) return resolve(process.env.PECKHAMR_STATIC);
	return existsSync('static') ? resolve('static') : resolve('build/client');
}
