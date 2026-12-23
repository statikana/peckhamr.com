// Turn a `wrangler d1 export` dump into the SQLite file the self-hosted site uses
// (server/site/main.ts). D1's applied-migration list (d1_migrations) is copied to the table
// sqliteD1's applyMigrations reads (_peckhamr_migrations), so nothing re-runs on start.
//   node scripts/import-d1-export.mjs <auth|drive|notes|magic> <dump.sql> <out.sqlite>
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const [domain, dump, out] = process.argv.slice(2);
if (!domain || !dump || !out) {
	console.error('usage: import-d1-export.mjs <domain> <dump.sql> <out.sqlite>');
	process.exit(2);
}
for (const f of [out, `${out}-wal`, `${out}-shm`]) if (existsSync(f)) rmSync(f);
const db = new DatabaseSync(out);
db.exec('PRAGMA foreign_keys = OFF;');
// Raw NULs only occur inside string literals (e.g. extracted PDF text); SQLite stops reading
// SQL at a NUL, so splice them back in as char(0), which stores the same value.
db.exec(readFileSync(dump, 'utf8').replaceAll('\0', "'||char(0)||'"));
db.exec(`CREATE TABLE IF NOT EXISTS _peckhamr_migrations (
	domain TEXT NOT NULL, name TEXT NOT NULL, applied_at INTEGER NOT NULL, PRIMARY KEY (domain, name))`);
const hasD1 = db
	.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'd1_migrations'")
	.get();
const names = hasD1 ? db.prepare('SELECT name FROM d1_migrations ORDER BY id').all().map((r) => r.name) : [];
const ins = db.prepare('INSERT OR IGNORE INTO _peckhamr_migrations (domain, name, applied_at) VALUES (?, ?, ?)');
for (const n of names) ins.run(domain, n, Date.now());
db.exec('PRAGMA journal_mode = WAL;');
const tables = db
	.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
	.all()
	.map((r) => `${r.name}=${db.prepare(`SELECT COUNT(*) AS n FROM "${r.name}"`).get().n}`);
console.log(`${domain}: ${names.length} migrations recorded; ${tables.join(' ')}`);
db.close();
