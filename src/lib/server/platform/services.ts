/**
 * What server code works with: the databases, the file store, Cosmo's folder and settings.
 * Everything is opened on first use (platform.ts). Tests put their own in place with
 * `replaceServices`, and get an error for anything they didn't bring.
 */
import type { CosmoTree } from '../cosmo/tree.ts';
import { getBucket, getDb, getTree } from './platform.ts';

export interface Services {
	/** Accounts, sign-ins and keys, and Cosmo's index, links and jobs (site.sqlite). */
	site: Database;
	/** What can be rebuilt: the vault's notes and the passages search and Ask look through (index.sqlite). */
	index: Database;
	/** Uploads, Studio jobs and nightly dumps, and Cosmo's files by their key. */
	files: FileStore;
	/** Cosmo's folder. */
	cosmo: CosmoTree;
	/** Settings on top of the process environment. */
	env: Record<string, string>;
}

const real: Services = {
	get site() { return getDb('site'); },
	get index() { return getDb('index'); },
	get files() { return getBucket(); },
	get cosmo() { return getTree(); },
	env: {}
};

/** On globalThis like platform.ts, since server/site/main.ts is a bundle of its own. */
const KEY = Symbol.for('peckhamr.services');
const shared = globalThis as { [KEY]?: Services };

export const services = (): Services => shared[KEY] ?? real;

/** A setting from the environment (secrets included), or ''. */
export const env = (name: string): string => services().env[name] || process.env[name] || '';

/** For tests. Null goes back to the real ones. */
export function replaceServices(own: Partial<Services> | null): void {
	if (!own) return void delete shared[KEY];
	shared[KEY] = new Proxy({ env: {}, ...own } as Services, {
		get(target, name) {
			if (name in target) return target[name as keyof Services];
			throw new Error(`This test has no ${String(name)}`);
		}
	});
}
