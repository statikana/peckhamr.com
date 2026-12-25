import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimJob } from './queue.ts';
import { signTicket, TICKET_TTL_MS, TICKET_VERSION, verifyTicket } from './ticket.ts';
import { replaceServices } from '../platform/services.ts';
import { openSqlite } from '../platform/sqlite.ts';

test('a ticket that ran out while its job waited is signed again as the job is claimed', async (t) => {
	const db = openSqlite(':memory:', { migrate: ['drive'] });
	replaceServices({ site: db, env: { RIG_RUNNER_SECRET: 'secret' } });
	t.after(() => (db.close(), replaceServices(null)));
	const issued = Date.UTC(2026, 11, 20);
	const old = await signTicket(
		{ v: TICKET_VERSION, job: 'j1', type: 'transcribe', input: { r2_key: 'k', bytes: 1, sha256: 'x', name: 'a.mp4' }, options: {}, limits: { max_seconds: 3600, max_memory_mb: 12288, max_output_bytes: 1, gpu: true }, caller: { kind: 'owner', ref: 'owner' }, issued_at: issued, expires_at: issued + TICKET_TTL_MS },
		'secret'
	);
	await db.prepare("INSERT INTO studio_jobs (id, filename, mime_type, options_json, input_r2_key, status, created_at, updated_at, owner_id, op, ticket, batch) VALUES ('j1', 'a.mp4', 'video/mp4', '{}', 'k', 'queued', ?, ?, 'me', 'transcribe', ?, 1)").bind(issued, issued, JSON.stringify(old)).run();
	const now = issued + 3 * TICKET_TTL_MS;
	const claimed = (await claimJob(db, 'rig', ['transcribe'], now))!;
	assert.equal(claimed.ticket.expires_at, now + TICKET_TTL_MS);
	assert.equal(claimed.ticket.job, 'j1');
	assert.deepEqual(claimed.ticket.limits, old.limits);
	assert.notEqual(claimed.ticket.sig, old.sig);
	assert.equal(await verifyTicket(claimed.ticket, 'secret'), true);
});
