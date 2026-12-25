/**
 * The site's runtime resources: the two SQLite databases (migrated when first opened), the
 * file bucket, the static files and background tasks.
 *
 * Data lives in $PECKHAMR_DATA (/var/lib/peckhamr on the rig), else ./.data for local dev:
 *   db/site.sqlite                       everything real: accounts, keys, Cosmo's index, jobs, course plans,
 *                                        photos of pages (migrations: auth/, drive/); backed up nightly
 *   db/index.sqlite                      what can be rebuilt: the vault's notes, and the passages search and
 *                                        Ask look through (migrations: index/); not backed up
 *   files/                               note images, uploads, Studio jobs, nightly dumps
 *   cosmo/                               Cosmo Drive's files, a real folder ($COSMO_ROOT; /srv/cosmo on the rig)
 *
 * One instance per process, kept on globalThis: server/site/main.ts is bundled separately from
 * the SvelteKit app, and both must share the same connections.
 *
 * Other code reaches these through `services()` and `env()` in services.ts, which tests can replace.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CosmoStore, CosmoTree } from '../cosmo/tree.ts';
import type { FileStore } from './fileStore.ts';
import { NotesIndex } from '../notes/vaultIndex.ts';
import { OWNER_USER_ID } from '../auth/owner.ts';
import type { MigrationDomain } from './migrations.ts';
import { mergeIntoSite, takeNotesData } from './mergeSite.ts';
import { applyMigrations, openSqlite, type SqliteDatabase } from './sqlite.ts';

interface Runtime {
	dataDir: string;
	dbs: Partial<Record<DatabaseName, SqliteDatabase>>;
	bucket?: FileStore;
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

/** The database files, and the migration folders each one holds. */
export const DATABASES = { site: ['auth', 'drive'], index: ['index'] } as const satisfies Record<string, readonly MigrationDomain[]>;
export type DatabaseName = keyof typeof DATABASES;

/** Open (and migrate, the first time) one of the site's databases. */
export function getDb(name: DatabaseName): SqliteDatabase {
	const rt = runtime();
	const open = rt.dbs[name];
	if (open) return open;
	const dir = join(rt.dataDir, 'db');
	mkdirSync(dir, { recursive: true });
	if (name === 'site') mergeIntoSite(dir);
	const db = openSqlite(join(dir, `${name}.sqlite`));
	for (const domain of DATABASES[name]) {
		const ran = applyMigrations(db, domain);
		if (ran.length) console.log(`[peckhamr] ${name}: applied ${domain}/${ran.join(`, ${domain}/`)}`);
	}
	if (name === 'site') takeNotesData(db.sqlite, dir);
	rt.dbs[name] = db;
	return db;
}

/** Open every database now, so a bad migration stops the server at startup. */
export function openAll(): void {
	for (const name of Object.keys(DATABASES) as DatabaseName[]) getDb(name);
	getBucket();
}

export function getBucket(): FileStore {
	const rt = runtime();
	return (rt.bucket ??= new CosmoStore(join(rt.dataDir, 'files'), cosmoRoot()));
}

export function cosmoRoot(): string {
	return resolve(process.env.COSMO_ROOT || join(runtime().dataDir, 'cosmo'));
}

/** Cosmo's folder, and what keeps the drive database in step with it. */
export function getTree(): CosmoTree {
	const rt = runtime();
	return (rt.tree ??= new CosmoTree(cosmoRoot(), getDb('site'), getBucket(), OWNER_USER_ID));
}

/** Class notes from the vault's folder, $VAULT_ROOT. Null where there is none (local dev, usually). */
export function getNotesIndex(): NotesIndex | null {
	const rt = runtime();
	const root = process.env.VAULT_ROOT;
	return (rt.notes ??= root ? new NotesIndex(getDb('index'), resolve(root)) : null);
}

/**
 * Run work after the response is sent. Failures are logged, and shutdown waits for it.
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
