import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { replaceServices } from '../platform/services.ts';
import { openSqlite } from '../platform/sqlite.ts';
import { getStatus } from './status.ts';

const NOW = 1_800_000_000_000;

function withFiles(files: Record<string, string>) {
	const db = openSqlite(':memory:', { migrate: ['drive'] });
	const bucket = {
		async get(key: string) {
			return key in files ? { text: async () => files[key], uploaded: new Date(NOW - 1000) } : null;
		}
	};
	replaceServices({ site: db, files: bucket as unknown as FileStore, env: { OLLAMA_URL: 'http://127.0.0.1:1' } });
	return db;
}

test('status combines the rig file, check-ins, jobs and the last maintenance run', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'status-'));
	const rigFile = join(dir, 'status.json');
	writeFileSync(rigFile, JSON.stringify({ updated_at: NOW - 10_000, gpu: { name: 'RTX 4090', util: 40, mem_used_mb: 20000, mem_total_mb: 24564, temp_c: 55, power_w: 200 }, services: { peckhamr: 'active' } }));
	process.env.RIG_STATUS_FILE = rigFile;

	const db = withFiles({
		'backups/last-run.json': JSON.stringify({
			ran_at: new Date(NOW - 3_600_000).toISOString(),
			results: [
				{ step: 'backup_d1', ok: true, detail: {} },
				{ step: 'purge_trash', ok: false, detail: 'disk full' }
			]
		})
	});
	await db.batch([
		db.prepare("INSERT INTO device_state (key, value, updated_at) VALUES ('runner_last_seen', 'rig@1', ?)").bind(NOW - 5_000)
	]);

	const st = await getStatus(NOW);
	assert.equal(st.rig?.gpu?.name, 'RTX 4090');
	assert.equal(st.rig?.stale, false);
	assert.deepEqual(st.runner, { name: 'rig', last_seen: NOW - 5_000, online: true });
	assert.equal(st.ollama.ok, false, 'unreachable Ollama is reported, not thrown');
	assert.equal(st.maintenance?.ok, false);
	assert.equal(st.maintenance?.at, NOW - 3_600_000);
	assert.deepEqual(st.maintenance?.steps[1], { step: 'purge_trash', ok: false, error: 'disk full' });
	assert.deepEqual(st.jobs, []);
	assert.deepEqual(st.gpu, { hold: null, running: [], waiting: [], left_s: 0, batches: [] });
	db.close();
});

test('missing sources come back empty, and an old rig file is marked stale', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'status-'));
	process.env.RIG_STATUS_FILE = join(dir, 'missing.json');
	const db = withFiles({});
	let st = await getStatus(NOW);
	assert.equal(st.rig, null);
	assert.equal(st.runner, null);
	assert.equal(st.maintenance, null);

	const rigFile = join(dir, 'old.json');
	writeFileSync(rigFile, JSON.stringify({ updated_at: NOW - 10 * 60_000 }));
	process.env.RIG_STATUS_FILE = rigFile;
	st = await getStatus(NOW);
	assert.equal(st.rig?.stale, true);
	db.close();
});
