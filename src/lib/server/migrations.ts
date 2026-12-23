/**
 * The SQL migrations in migrations/<domain>/*.sql, read from disk in name order.
 *
 * The directory is $PECKHAMR_MIGRATIONS, else ./migrations from the working directory: the repo
 * root for `npm run dev` and `node --test`, and the package folder on the rig, where the Nix
 * build copies migrations/ next to build/ (~/nixos/modules/rig/website.nix).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const DOMAINS = ['auth', 'drive', 'notes', 'magic'] as const;
export type MigrationDomain = (typeof DOMAINS)[number];

export interface Migration {
	name: string;
	sql: string;
}

export function migrationsDir(): string {
	return resolve(process.env.PECKHAMR_MIGRATIONS || 'migrations');
}

const cache = new Map<MigrationDomain, readonly Migration[]>();

export function loadMigrations(domain: MigrationDomain): readonly Migration[] {
	const hit = cache.get(domain);
	if (hit) return hit;
	const dir = join(migrationsDir(), domain);
	if (!existsSync(dir)) {
		throw new Error(`No migrations for ${domain} at ${dir} (set PECKHAMR_MIGRATIONS or run from the repo root)`);
	}
	const list = readdirSync(dir)
		.filter((f) => f.endsWith('.sql'))
		.sort()
		.map((name) => ({ name, sql: readFileSync(join(dir, name), 'utf8') }));
	cache.set(domain, list);
	return list;
}
