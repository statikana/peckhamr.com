import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { createSqliteD1 } from '../src/lib/server/sqliteD1.ts';
import { DOMAINS, GENERATED_PATH, renderGeneratedModule } from './gen-migrations.mjs';

describe('D1 migrations', () => {
	it('migrations.generated.ts matches migrations/<domain>/*.sql (run `npm run db:gen`)', () => {
		assert.equal(readFileSync(GENERATED_PATH, 'utf8'), renderGeneratedModule());
	});

	it('0001 baselines only use IF NOT EXISTS, so applying them to existing production DBs is a no-op', () => {
		for (const domain of DOMAINS) {
			const sql = readFileSync(new URL(`../migrations/${domain}/0001_initial.sql`, import.meta.url), 'utf8');
			const creates = sql.match(/CREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX)\b[^;]*/gi) ?? [];
			assert.ok(creates.length > 0, `${domain}: no CREATE statements`);
			for (const stmt of creates) {
				assert.match(stmt, /IF NOT EXISTS/i, `${domain}: ${stmt.split('\n')[0]}`);
			}
			assert.doesNotMatch(sql, /\b(DROP|ALTER|DELETE|UPDATE|INSERT)\b/i, `${domain}: baseline must be pure DDL`);
		}
	});

	it('every domain applies cleanly to a fresh database, and twice in a row', () => {
		for (const domain of DOMAINS) {
			const db = createSqliteD1(':memory:', { migrate: [domain] });
			try {
				const again = createSqliteD1(':memory:', { migrate: [domain] });
				again.sqlite.exec(readFileSync(new URL(`../migrations/${domain}/0001_initial.sql`, import.meta.url), 'utf8'));
				again.close();
			} finally {
				db.close();
			}
		}
	});
});
