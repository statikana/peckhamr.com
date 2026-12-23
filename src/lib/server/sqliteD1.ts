import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { loadMigrations, type MigrationDomain } from './migrations.ts';

export type SqliteD1Database = D1Database & {
	close(): void;
	readonly sqlite: DatabaseSync;
};

function toSqlInput(value: unknown): SQLInputValue {
	if (value === undefined || value === null) return null;
	if (typeof value === 'boolean') return value ? 1 : 0;
	if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'string') {
		return value;
	}
	if (ArrayBuffer.isView(value)) {
		return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
	}
	if (value instanceof ArrayBuffer) {
		return new Uint8Array(value);
	}
	return String(value);
}

function makeMeta(changes = 0, lastRowId = 0): D1Meta & Record<string, unknown> {
	return {
		duration: 0,
		size_after: 0,
		rows_read: 0,
		rows_written: changes,
		last_row_id: lastRowId,
		changed_db: changes > 0,
		changes
	};
}

class SqliteD1PreparedStatement {
	readonly sql: string;
	readonly params: SQLInputValue[];
	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync, sql: string, params: SQLInputValue[] = []) {
		this.db = db;
		this.sql = sql;
		this.params = params;
	}

	bind(...values: unknown[]): D1PreparedStatement {
		return new SqliteD1PreparedStatement(
			this.db,
			this.sql,
			values.map(toSqlInput)
		) as unknown as D1PreparedStatement;
	}

	async first<T = unknown>(colName?: string): Promise<T | null> {
		const stmt = this.db.prepare(this.sql);
		const row = stmt.get(...this.params) as Record<string, unknown> | undefined;
		if (row === undefined) return null;
		const plain = { ...row };
		if (colName !== undefined) {
			const val = plain[colName];
			return val === undefined || val === null ? null : (val as T);
		}
		return plain as T;
	}

	async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
		return this.execAllSync<T>();
	}

	async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
		return this.execRunSync<T>();
	}

	execAllSync<T = Record<string, unknown>>(): D1Result<T> {
		const stmt = this.db.prepare(this.sql);
		const rows = stmt.all(...this.params) as Record<string, unknown>[];
		const results = rows.map((row) => ({ ...row }) as T);
		return {
			success: true,
			meta: makeMeta(0, 0),
			results
		};
	}

	execRunSync<T = Record<string, unknown>>(): D1Result<T> {
		const stmt = this.db.prepare(this.sql);
		const info = stmt.run(...this.params);
		return {
			success: true,
			meta: makeMeta(Number(info.changes), Number(info.lastInsertRowid)),
			results: []
		};
	}

	execBatchItemSync<T = unknown>(): D1Result<T> {
		const stmt = this.db.prepare(this.sql);
		if (stmt.columns().length > 0) {
			const rows = stmt.all(...this.params) as Record<string, unknown>[];
			return {
				success: true,
				meta: makeMeta(0, 0),
				results: rows.map((row) => ({ ...row }) as T)
			};
		}
		const info = stmt.run(...this.params);
		return {
			success: true,
			meta: makeMeta(Number(info.changes), Number(info.lastInsertRowid)),
			results: []
		};
	}
}

export interface CreateSqliteD1Options {
	/** Apply these domains' migrations (migrations/<domain>/*.sql) after opening. */
	migrate?: MigrationDomain[];
}

/**
 * Runs any pending migrations for `domain` (migrations/<domain>/*.sql), each in its own
 * transaction. Applied migrations are tracked per domain in `_peckhamr_migrations`, so one
 * SQLite file can host several domains (as tests do). Returns the names applied.
 */
export function applyMigrations(db: SqliteD1Database, domain: MigrationDomain): string[] {
	const sqlite = db.sqlite;
	sqlite.exec(`CREATE TABLE IF NOT EXISTS _peckhamr_migrations (
		domain TEXT NOT NULL,
		name TEXT NOT NULL,
		applied_at INTEGER NOT NULL,
		PRIMARY KEY (domain, name)
	)`);
	const applied = new Set(
		sqlite
			.prepare('SELECT name FROM _peckhamr_migrations WHERE domain = ?')
			.all(domain)
			.map((r) => String(r.name))
	);
	const ran: string[] = [];
	for (const migration of loadMigrations(domain)) {
		if (applied.has(migration.name)) continue;
		sqlite.exec('BEGIN;');
		try {
			sqlite.exec(migration.sql);
			sqlite
				.prepare('INSERT INTO _peckhamr_migrations (domain, name, applied_at) VALUES (?, ?, ?)')
				.run(domain, migration.name, Date.now());
			sqlite.exec('COMMIT;');
		} catch (err) {
			try {
				sqlite.exec('ROLLBACK;');
			} catch {
				// already rolled back
			}
			throw new Error(
				`Migration ${domain}/${migration.name} failed: ${err instanceof Error ? err.message : err}`
			);
		}
		ran.push(migration.name);
	}
	return ran;
}

/**
 * A small async database API over Node 24's built-in `node:sqlite` (`DatabaseSync`). It keeps
 * the shape of Cloudflare D1's (prepare/bind/first/all/run, batch), which the app was written
 * against; the types are in src/server-types.d.ts.
 */
export function createSqliteD1(path: string, options: CreateSqliteD1Options = {}): SqliteD1Database {
	const sqlite = new DatabaseSync(path, { timeout: 5000 });
	sqlite.exec('PRAGMA journal_mode = WAL;');
	sqlite.exec('PRAGMA busy_timeout = 5000;');

	const wrapper = {
		sqlite,
		close(): void {
			if (sqlite.isOpen) {
				sqlite.close();
			}
		},
		prepare(query: string): D1PreparedStatement {
			return new SqliteD1PreparedStatement(sqlite, query) as unknown as D1PreparedStatement;
		},
		async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
			if (statements.length === 0) return [];
			sqlite.exec('BEGIN;');
			try {
				const out: D1Result<T>[] = [];
				for (const rawStmt of statements) {
					if (!(rawStmt instanceof SqliteD1PreparedStatement)) {
						throw new TypeError('sqliteD1.batch received a statement from another D1 instance');
					}
					out.push(rawStmt.execBatchItemSync<T>());
				}
				sqlite.exec('COMMIT;');
				return out;
			} catch (err) {
				try {
					sqlite.exec('ROLLBACK;');
				} catch {
					// Ignore rollback errors if SQLite already rolled back automatically.
				}
				throw err;
			}
		}
	};

	const db = wrapper as unknown as SqliteD1Database;
	for (const domain of options.migrate ?? []) {
		applyMigrations(db, domain);
	}
	return db;
}
