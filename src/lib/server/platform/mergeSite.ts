/**
 * Until 2026-12-25 accounts lived in auth.sqlite and Cosmo in drive.sqlite. They are one database
 * now, site.sqlite, which holds both migration domains (`_peckhamr_migrations` records the domain of
 * each). On the first start without site.sqlite this builds it from the two:
 *
 *   1. a consistent copy of drive.sqlite (VACUUM INTO), as site.sqlite.new
 *   2. every table of auth.sqlite created in it and filled, then its indexes, and its migration records
 *   3. Cloudflare D1's old `d1_migrations` table left out (both had one; nothing reads it)
 *   4. checked: SQLite's integrity check, and the same number of rows in every table as before
 *   5. renamed to site.sqlite
 *
 * auth.sqlite and drive.sqlite are left as they were, so going back to a version from before can
 * still start (with the data of the moment of the merge).
 */
import { existsSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Cloudflare D1's own migration table, from before the site ran on the rig. */
const LEFT_OUT = new Set(['d1_migrations']);

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;

type Item = { type: string; name: string; sql: string };

function tables(db: DatabaseSync, schema = 'main'): Item[] {
	return db
		.prepare(`SELECT type, name, sql FROM ${schema}.sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type = 'table' DESC, name`)
		.all() as Item[];
}

function counts(path: string): Map<string, number> {
	const db = new DatabaseSync(path, { readOnly: true });
	try {
		const out = new Map<string, number>();
		for (const t of tables(db).filter((i) => i.type === 'table' && !/^CREATE VIRTUAL/i.test(i.sql))) {
			out.set(t.name, Number((db.prepare(`SELECT COUNT(*) AS n FROM ${quote(t.name)}`).get() as { n: number }).n));
		}
		return out;
	} finally {
		db.close();
	}
}

/** Builds site.sqlite from auth.sqlite and drive.sqlite in `dir` if it isn't there yet. True if it did. */
export function mergeIntoSite(dir: string): boolean {
	const site = join(dir, 'site.sqlite');
	const auth = join(dir, 'auth.sqlite');
	const drive = join(dir, 'drive.sqlite');
	if (existsSync(site) || (!existsSync(auth) && !existsSync(drive))) return false;

	const tmp = `${site}.new`;
	for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`]) rmSync(f, { force: true });

	if (existsSync(drive)) {
		const from = new DatabaseSync(drive);
		try {
			from.exec(`VACUUM INTO ${literal(tmp)}`);
		} finally {
			from.close();
		}
	}
	const db = new DatabaseSync(tmp);
	try {
		if (existsSync(auth)) {
			db.exec(`ATTACH DATABASE ${literal(auth)} AS a`);
			const items = tables(db, 'a');
			const virtual = items.find((i) => /^CREATE VIRTUAL/i.test(i.sql));
			if (virtual) throw new Error(`auth.sqlite has a virtual table (${virtual.name}); merge it by hand`);
			const taken = new Set(tables(db).map((i) => i.name));
			db.exec('BEGIN');
			db.exec('CREATE TABLE IF NOT EXISTS _peckhamr_migrations (domain TEXT NOT NULL, name TEXT NOT NULL, applied_at INTEGER NOT NULL, PRIMARY KEY (domain, name))');
			for (const item of items) {
				if (LEFT_OUT.has(item.name) || LEFT_OUT.has(item.sql.match(/\bON\s+"?(\w+)/i)?.[1] ?? '')) continue;
				if (item.name === '_peckhamr_migrations') {
					db.exec('INSERT OR IGNORE INTO main._peckhamr_migrations (domain, name, applied_at) SELECT domain, name, applied_at FROM a._peckhamr_migrations');
					continue;
				}
				if (taken.has(item.name)) throw new Error(`both databases have ${item.type} ${item.name}`);
				db.exec(item.sql);
				if (item.type === 'table') db.exec(`INSERT INTO main.${quote(item.name)} SELECT * FROM a.${quote(item.name)}`);
			}
			db.exec('COMMIT');
			db.exec('DETACH DATABASE a');
		}
		for (const name of LEFT_OUT) db.exec(`DROP TABLE IF EXISTS ${quote(name)}`);
		const check = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
		if (check.integrity_check !== 'ok') throw new Error(`integrity check: ${check.integrity_check}`);
	} catch (err) {
		db.close();
		rmSync(tmp, { force: true });
		throw new Error(`Couldn't merge auth.sqlite and drive.sqlite into site.sqlite: ${err instanceof Error ? err.message : err}`);
	}
	db.close();

	const merged = counts(tmp);
	for (const from of [auth, drive].filter((p) => existsSync(p))) {
		for (const [name, n] of counts(from)) {
			if (name === '_peckhamr_migrations' || LEFT_OUT.has(name)) continue;
			if (merged.get(name) !== n) {
				rmSync(tmp, { force: true });
				throw new Error(`Couldn't merge into site.sqlite: ${name} has ${merged.get(name)} rows, ${from} had ${n}`);
			}
		}
	}
	renameSync(tmp, site);
	console.log(`[peckhamr] merged auth.sqlite and drive.sqlite into site.sqlite (${merged.size} tables); the old files stay as they were`);
	return true;
}

/** Real data that lived in notes.sqlite until 2026-12-25, which became index.sqlite (only what can be rebuilt). */
const FROM_NOTES = ['note_uploads', 'course_user_plans', 'course_plan_snapshots'] as const;

/**
 * Copies the photos of pages and the course plans from notes.sqlite into site.sqlite, once (it
 * records doing so in `_peckhamr_migrations` as moved/notes-data). notes.sqlite stays as it was.
 * `site` must have the drive migrations applied (0014 makes the tables). True if it copied.
 */
export function takeNotesData(site: DatabaseSync, dir: string): boolean {
	const notes = join(dir, 'notes.sqlite');
	if (!existsSync(notes)) return false;
	if (site.prepare("SELECT 1 FROM _peckhamr_migrations WHERE domain = 'moved' AND name = 'notes-data'").get()) return false;
	site.exec(`ATTACH DATABASE ${literal(notes)} AS n`);
	try {
		const there = new Set((site.prepare("SELECT name FROM n.sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((r) => r.name));
		site.exec('BEGIN');
		try {
			for (const t of FROM_NOTES) {
				if (!there.has(t)) continue;
				const cols = (site.prepare(`SELECT name FROM pragma_table_info(${literal(t)})`).all() as Array<{ name: string }>).map((c) => quote(c.name)).join(', ');
				site.exec(`INSERT OR IGNORE INTO main.${quote(t)} (${cols}) SELECT ${cols} FROM n.${quote(t)}`);
				const [a, b] = [`main.${quote(t)}`, `n.${quote(t)}`].map((x) => Number((site.prepare(`SELECT COUNT(*) AS c FROM ${x}`).get() as { c: number }).c));
				if (a < b) throw new Error(`${t}: ${a} rows here, ${b} in notes.sqlite`);
			}
			site.prepare("INSERT INTO _peckhamr_migrations (domain, name, applied_at) VALUES ('moved', 'notes-data', ?)").run(Date.now());
			site.exec('COMMIT');
		} catch (err) {
			site.exec('ROLLBACK');
			throw new Error(`Couldn't move the photos of pages and course plans out of notes.sqlite: ${err instanceof Error ? err.message : err}`);
		}
	} finally {
		site.exec('DETACH DATABASE n');
	}
	console.log('[peckhamr] moved photos of pages and course plans from notes.sqlite into site.sqlite; notes.sqlite stays as it was');
	return true;
}
