/**
 * Nightly maintenance, run at 09:17 UTC by server/site/main.ts:
 *   1. Back up every database as gzipped SQL to the file bucket at _backups/d1/<YYYY-MM-DD>/<db>.sql.gz,
 *      keeping BACKUP_RETENTION_DAYS days of copies.
 *   1b. Restore each dump into an empty database to prove it loads (verify_backup); old days
 *       are pruned only after that passes.
 *   2. Permanently delete Drive files and folders that have been in the trash for TRASH_RETENTION_MS,
 *      and forget files that vanished from Cosmo's folder as long ago.
 *   3. Release abandoned upload-link uploads, and drop expired sessions, pairing codes and metrics grants.
 * Each step runs even if an earlier one fails; the outcome is written to _backups/last-run.json.
 *
 * Restoring a backup: docs/operations.md.
 */
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import { deleteKeysForTarget, pruneKeyFiles, releaseAllStale, type MultipartBucket } from './driveKeys.ts';
import type { CosmoTree } from './node/cosmoTree.ts';
import { purgeOldJobs } from './studioApi.ts';

export const DAY_MS = 24 * 3600 * 1000;
export const TRASH_RETENTION_MS = 30 * DAY_MS;
export const BACKUP_RETENTION_DAYS = 30;
export const BACKUP_PREFIX = '_backups/d1/';
export const LAST_RUN_KEY = '_backups/last-run.json';

/** The slice of R2 the backups and the trash purge use. */
export interface MaintenanceBucket extends MultipartBucket {
	put(key: string, value: ArrayBuffer | Uint8Array | string, options?: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> }): Promise<unknown>;
	delete(keys: string | string[]): Promise<void>;
	get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer>; customMetadata?: Record<string, string> } | null>;
	list(options: { prefix?: string; delimiter?: string; cursor?: string; limit?: number }): Promise<{
		objects: Array<{ key: string }>;
		delimitedPrefixes: string[];
		truncated: boolean;
		cursor?: string;
	}>;
}

export interface MaintenanceEnv {
	AUTH_DB?: D1Database;
	DRIVE_DB?: D1Database;
	NOTES_DB?: D1Database;
	MAGIC_DB?: D1Database;
	DRIVE_BUCKET?: unknown;
	COSMO_TREE?: Pick<CosmoTree, 'sync' | 'change' | 'forgetMissing'>;
}

// ---- SQL dump ----

function quoteIdent(name: string): string {
	return `"${name.replace(/"/g, '""')}"`;
}

function toHex(bytes: Uint8Array): string {
	let s = '';
	for (const b of bytes) s += b.toString(16).padStart(2, '0');
	return s;
}

export function sqlLiteral(v: unknown): string {
	if (v === null || v === undefined) return 'NULL';
	if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
	if (typeof v === 'bigint') return v.toString();
	if (typeof v === 'boolean') return v ? '1' : '0';
	if (v instanceof ArrayBuffer) return `X'${toHex(new Uint8Array(v))}'`;
	if (ArrayBuffer.isView(v)) return `X'${toHex(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))}'`;
	// D1 returns BLOB columns as arrays of byte values.
	if (Array.isArray(v)) return `X'${toHex(Uint8Array.from(v as number[]))}'`;
	const s = String(v);
	// A NUL inside a quoted literal ends the statement for SQLite's parser, so the dump wouldn't
	// load. Write such text as its UTF-8 bytes cast back to TEXT (same value, NULs included).
	if (s.includes('\0')) return `CAST(X'${toHex(new TextEncoder().encode(s))}' AS TEXT)`;
	return `'${s.replace(/'/g, "''")}'`;
}

interface SchemaRow {
	type: string;
	name: string;
	sql: string;
}

/**
 * Names of the full-text indexes. They are saved empty and filled again from what they index
 * (notesIndex.ts); SQLite makes their inner tables, `<name>_...`, itself.
 */
const searchIndexes = (schema: Array<{ name: string; sql: string | null }>) => schema.filter((i) => /^CREATE VIRTUAL TABLE/i.test(i.sql || '')).map((i) => i.name);

/**
 * Full logical dump: CREATE TABLE statements, one INSERT per row, then indexes.
 * One row per statement keeps each statement under D1's statement size limit for ordinary rows.
 */
export async function dumpDatabase(db: D1Database, pageSize = 500): Promise<{ sql: string; rows: Record<string, number> }> {
	const schema = await db
		.prepare(
			`SELECT type, name, sql FROM sqlite_master
			 WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'
			 ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END, name`
		)
		.all<SchemaRow>();
	const virtual = searchIndexes(schema.results || []);
	const items = (schema.results || []).filter((i) => !virtual.some((v) => i.name.startsWith(`${v}_`)));
	const out: string[] = [`-- D1 backup, ${new Date().toISOString()}`];
	const rows: Record<string, number> = {};

	for (const t of items.filter((i) => i.type === 'table')) {
		out.push('', `${t.sql};`);
		if (virtual.includes(t.name)) continue;
		let count = 0;
		for (let offset = 0; ; offset += pageSize) {
			const page = await db
				.prepare(`SELECT * FROM ${quoteIdent(t.name)} LIMIT ? OFFSET ?`)
				.bind(pageSize, offset)
				.all<Record<string, unknown>>();
			const results = page.results || [];
			for (const row of results) {
				const cols = Object.keys(row);
				out.push(
					`INSERT INTO ${quoteIdent(t.name)} (${cols.map(quoteIdent).join(', ')}) VALUES (${cols.map((c) => sqlLiteral(row[c])).join(', ')});`
				);
			}
			count += results.length;
			if (results.length < pageSize) break;
		}
		rows[t.name] = count;
	}
	const rest = items.filter((i) => i.type !== 'table');
	if (rest.length) out.push('');
	for (const i of rest) out.push(`${i.sql};`);
	out.push('');
	return { sql: out.join('\n'), rows };
}

export async function gzip(text: string): Promise<Uint8Array> {
	const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function backupDate(now: number): string {
	return new Date(now).toISOString().slice(0, 10);
}

export async function backupDatabases(
	bucket: MaintenanceBucket,
	dbs: Record<string, D1Database | undefined>,
	now: number
): Promise<Record<string, { bytes: number; rows: number }>> {
	const date = backupDate(now);
	const done: Record<string, { bytes: number; rows: number }> = {};
	for (const [name, db] of Object.entries(dbs)) {
		if (!db) throw new Error(`${name} is not bound`);
		const { sql, rows } = await dumpDatabase(db);
		const body = await gzip(sql);
		const total = Object.values(rows).reduce((a, b) => a + b, 0);
		await bucket.put(`${BACKUP_PREFIX}${date}/${name}.sql.gz`, body, {
			httpMetadata: { contentType: 'application/gzip' },
			customMetadata: { rows: String(total), tables: String(Object.keys(rows).length) }
		});
		done[name] = { bytes: body.byteLength, rows: total };
	}
	return done;
}

/**
 * Restores each of the day's dumps into an empty in-memory database: the SQL must load, pass
 * SQLite's integrity check, and hold as many rows as the backup recorded. A backup nobody has
 * restored isn't known to be one.
 */
export async function verifyBackups(bucket: MaintenanceBucket, now: number): Promise<Record<string, { rows: number; tables: number }>> {
	const date = backupDate(now);
	const { objects } = await listAll(bucket, `${BACKUP_PREFIX}${date}/`);
	const dumps = objects.filter((k) => k.endsWith('.sql.gz'));
	if (!dumps.length) throw new Error(`no backups for ${date}`);
	const out: Record<string, { rows: number; tables: number }> = {};
	for (const key of dumps) {
		const name = key.slice(key.lastIndexOf('/') + 1, -'.sql.gz'.length);
		const obj = await bucket.get(key);
		if (!obj) throw new Error(`${name}: missing`);
		const sql = gunzipSync(new Uint8Array(await obj.arrayBuffer())).toString('utf8');
		const db = new DatabaseSync(':memory:');
		try {
			db.exec(sql);
			const check = db.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
			if (check?.integrity_check !== 'ok') throw new Error(`${name}: integrity check says ${check?.integrity_check}`);
			const tables = db
				.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'")
				.all() as Array<{ name: string; sql: string | null }>;
			const virtual = searchIndexes(tables);
			let rows = 0;
			for (const t of tables.filter((t) => !virtual.some((v) => t.name === v || t.name.startsWith(`${v}_`)))) rows += Number((db.prepare(`SELECT COUNT(*) AS n FROM ${quoteIdent(t.name)}`).get() as { n: number }).n);
			const expected = Number(obj.customMetadata?.rows);
			if (Number.isFinite(expected) && obj.customMetadata?.rows !== undefined && expected !== rows) {
				throw new Error(`${name}: restored ${rows} rows, the backup recorded ${expected}`);
			}
			out[name] = { rows, tables: tables.length };
		} finally {
			db.close();
		}
	}
	return out;
}

async function listAll(bucket: MaintenanceBucket, prefix: string, delimiter?: string) {
	const objects: string[] = [];
	const prefixes: string[] = [];
	let cursor: string | undefined;
	do {
		const page = await bucket.list({ prefix, delimiter, cursor });
		objects.push(...page.objects.map((o) => o.key));
		prefixes.push(...(page.delimitedPrefixes || []));
		cursor = page.truncated ? page.cursor : undefined;
	} while (cursor);
	return { objects, prefixes };
}

/** Deletes backup days older than keepDays. Only call after today's backup succeeded. */
export async function pruneBackups(bucket: MaintenanceBucket, now: number, keepDays = BACKUP_RETENTION_DAYS): Promise<string[]> {
	const cutoff = backupDate(now - keepDays * DAY_MS);
	const { prefixes } = await listAll(bucket, BACKUP_PREFIX, '/');
	const removed: string[] = [];
	for (const p of prefixes) {
		const day = p.slice(BACKUP_PREFIX.length).replace(/\/$/, '');
		if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day >= cutoff) continue;
		const { objects } = await listAll(bucket, p);
		for (let i = 0; i < objects.length; i += 1000) await bucket.delete(objects.slice(i, i + 1000));
		removed.push(day);
	}
	return removed;
}

// ---- Trash ----

/**
 * Permanently deletes files and folders trashed more than TRASH_RETENTION_MS ago, with their
 * share links and search text. Anything still live inside a purged folder (restored on its own)
 * moves to the top of My Drive so it never points at a missing folder.
 */
export async function purgeTrash(db: D1Database, bucket: MaintenanceBucket, now: number, batch = 200): Promise<{ files: number; folders: number }> {
	const cutoff = now - TRASH_RETENTION_MS;
	let files = 0;
	for (;;) {
		const res = await db
			.prepare('SELECT id, r2_key FROM drive_files WHERE trashed_at > 0 AND trashed_at < ? LIMIT ?')
			.bind(cutoff, batch)
			.all<{ id: string; r2_key: string }>();
		const rows = res.results || [];
		if (!rows.length) break;
		const keys = rows.map((r) => r.r2_key).filter(Boolean);
		if (keys.length) await bucket.delete(keys);
		await db.batch(
			rows.flatMap((r) => [
				...deleteKeysForTarget(db, 'file', r.id),
				db.prepare('DELETE FROM drive_file_text WHERE file_id = ?').bind(r.id),
				db.prepare('DELETE FROM drive_files WHERE id = ?').bind(r.id)
			])
		);
		files += rows.length;
		if (rows.length < batch) break;
	}

	const folderRes = await db
		.prepare('SELECT id FROM drive_folders WHERE trashed_at > 0 AND trashed_at < ?')
		.bind(cutoff)
		.all<{ id: string }>();
	const folderIds = (folderRes.results || []).map((r) => r.id);
	for (let i = 0; i < folderIds.length; i += 50) {
		await db.batch(
			folderIds.slice(i, i + 50).flatMap((id) => [
				db.prepare("UPDATE drive_files SET folder_id = '' WHERE folder_id = ?").bind(id),
				db.prepare("UPDATE drive_folders SET parent_id = '' WHERE parent_id = ?").bind(id),
				...deleteKeysForTarget(db, 'folder', id),
				db.prepare('DELETE FROM drive_folders WHERE id = ?').bind(id)
			])
		);
	}
	return { files, folders: folderIds.length };
}

// ---- Expired auth rows ----

export async function cleanupAuth(db: D1Database, now: number): Promise<Record<string, number>> {
	const [sessions, pairs, grants] = await db.batch([
		db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
		db.prepare('DELETE FROM device_pair_codes WHERE expires_at < ?').bind(now - DAY_MS),
		db.prepare('DELETE FROM metrics_grants WHERE expires_at < ?').bind(now)
	]);
	return {
		sessions: sessions.meta.changes ?? 0,
		pair_codes: pairs.meta.changes ?? 0,
		metrics_grants: grants.meta.changes ?? 0
	};
}

// ---- Runner ----

export interface StepResult {
	step: string;
	ok: boolean;
	detail: unknown;
}

export async function runMaintenance(env: MaintenanceEnv, now = Date.now()): Promise<StepResult[]> {
	const bucket = env.DRIVE_BUCKET as MaintenanceBucket | undefined;
	const results: StepResult[] = [];
	const step = async (name: string, fn: () => Promise<unknown>) => {
		try {
			results.push({ step: name, ok: true, detail: await fn() });
		} catch (err) {
			console.error(`maintenance: ${name} failed`, err);
			results.push({ step: name, ok: false, detail: err instanceof Error ? err.message : String(err) });
		}
	};
	const need = <T>(v: T | undefined, what: string): T => {
		if (!v) throw new Error(`${what} is not bound`);
		return v;
	};

	await step('backup', () =>
		backupDatabases(
			need(bucket, 'DRIVE_BUCKET'),
			{ peckhamr_auth: env.AUTH_DB, peckhamr_drive: env.DRIVE_DB, peckhamr_notes: env.NOTES_DB, peckhamr_magic: env.MAGIC_DB },
			now
		)
	);
	if (results[0].ok) await step('verify_backup', () => verifyBackups(need(bucket, 'DRIVE_BUCKET'), now));
	// Old backups go only once today's are known to restore.
	if (results[0].ok && results[1].ok) await step('prune_backups', () => pruneBackups(need(bucket, 'DRIVE_BUCKET'), now));
	const tree = env.COSMO_TREE;
	await step('purge_trash', () => {
		const purge = () => purgeTrash(need(env.DRIVE_DB, 'DRIVE_DB'), need(bucket, 'DRIVE_BUCKET'), now);
		return tree ? tree.change(purge) : purge();
	});
	if (tree) await step('forget_missing', () => tree.forgetMissing(now));
	await step('stale_uploads', () => releaseAllStale(need(env.DRIVE_DB, 'DRIVE_DB'), need(bucket, 'DRIVE_BUCKET'), now));
	await step('old_studio_jobs', () => purgeOldJobs(need(env.DRIVE_DB, 'DRIVE_DB'), need(bucket, 'DRIVE_BUCKET'), now));
	await step('stale_key_records', () => pruneKeyFiles(need(env.DRIVE_DB, 'DRIVE_DB')));
	await step('expired_auth', () => cleanupAuth(need(env.AUTH_DB, 'AUTH_DB'), now));

	const summary = JSON.stringify({ ran_at: new Date(now).toISOString(), results }, null, 2);
	console.log(`maintenance: ${summary}`);
	await bucket?.put(LAST_RUN_KEY, summary, { httpMetadata: { contentType: 'application/json' } }).catch(() => {});
	return results;
}
