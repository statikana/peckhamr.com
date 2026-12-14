import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMigrations, createSqliteD1 } from './sqliteD1.ts';
import { KeyError, createKey, getKey, parseKeyOptions } from './driveKeys.ts';
import { RUNNER_TICKET_VECTOR, RUNNER_TYPES, canonicalJson, signTicket, verifyTicket, type Ticket } from './runnerTicket.ts';
import { CLAIM_GRACE_MS, MAX_ATTEMPTS, claimJob, completeJob, failJob, storeOutput } from './runnerQueue.ts';
import { buildTexOptions, cleanTexPath, getJob, jobView, queueJob } from './studioApi.ts';

const NOW = 9_000_000;
const SECRET = 'unit-test-secret';


function fakeR2() {
	const objects = new Map<string, number>();
	const bodies = new Map<string, ArrayBuffer>();
	const bucket = {
		async put(key: string, value: ArrayBuffer | string) {
			objects.set(key, typeof value === 'string' ? value.length : value.byteLength);
			if (typeof value !== 'string') bodies.set(key, value);
			return null;
		},
		async get(key: string) {
			const b = bodies.get(key);
			return b ? { arrayBuffer: async () => b } : null;
		},
		async delete(keys: string | string[]) {
			for (const k of Array.isArray(keys) ? keys : [keys]) objects.delete(k);
		}
	};
	return { bucket: bucket as unknown as R2Bucket, objects };
}

async function setup() {
	const db = createSqliteD1(':memory:');
	applyMigrations(db, 'drive');
	await db.prepare("INSERT INTO drive_folders (id, parent_id, owner_id, name, created_at, updated_at) VALUES ('docs', '', 'owner', 'Docs', 1, 1)").run();
	return { db, ...fakeR2() };
}

const texInput = (name = 'paper.zip', main = 'paper.tex') => buildTexOptions(name, main, '');

async function queueTex(db: D1Database, bucket: R2Bucket, opts: { key?: Awaited<ReturnType<typeof getKey>> | null; save?: string | null; now?: number } = {}) {
	return queueJob(
		db,
		bucket,
		{ ownerId: 'owner', key: opts.key ?? null, op: 'tex', name: 'paper.zip', mime: 'application/zip', options: texInput(), saveFolderId: opts.save ?? null, runnerSecret: SECRET },
		new TextEncoder().encode('PK fake zip').buffer as ArrayBuffer,
		opts.now ?? NOW
	);
}

test('canonical JSON sorts keys, has no whitespace and refuses floats', () => {
	assert.equal(canonicalJson({ b: 1, a: [true, null, 'x"y'], c: { z: 0, y: 'é' } }), '{"a":[true,null,"x\\"y"],"b":1,"c":{"y":"é","z":0}}');
	assert.throws(() => canonicalJson({ a: 1.5 }));
	assert.equal(canonicalJson({ a: undefined, b: 2 }), '{"b":2}');
});

test('tickets verify, and any change breaks them', async () => {
	const { secret, payload } = RUNNER_TICKET_VECTOR;
	const t = await signTicket(payload, secret);
	assert.match(t.sig, /^[A-Za-z0-9_-]{43}$/);
	assert.ok(await verifyTicket(t, secret));
	assert.ok(!(await verifyTicket(t, 'other')));
	assert.ok(!(await verifyTicket({ ...t, limits: { ...t.limits, max_seconds: 9999 } }, secret)), 'raised limit');
	assert.ok(!(await verifyTicket({ ...t, type: 'train' }, secret)), 'other type');
	// The vector the Rust runner checks: print it here so the two stay in step.
	assert.equal(t.sig, (await signTicket(payload, secret)).sig, 'deterministic');
	assert.equal(t.sig, 'fptn7V6iLzuzrsEtcmVK7xVqLjdMA8abCFQJRabUZaE', 'same value as rig-runner/tests/vectors.json');
});

test('TeX options: zip projects need a safe main path; single files use their own name', () => {
	assert.deepEqual(buildTexOptions('resume.tex', 'ignored.tex', ''), { main: 'resume.tex', engine: 'pdflatex', project: 'single' });
	assert.deepEqual(buildTexOptions('Thesis.ZIP', 'chapters/main.tex', 'XeLaTeX'), { main: 'chapters/main.tex', engine: 'xelatex', project: 'zip' });
	assert.deepEqual(buildTexOptions('p.zip', '', ''), { main: '', engine: 'pdflatex', project: 'zip' }, 'runner picks the entry file');
	assert.equal(buildTexOptions('my (draft)#2.tex', '', '').main, 'my _draft__2.tex');
	for (const bad of ['../x.tex', '/etc/x.tex', 'a//b.tex', 'a/./b.tex', 'x.sty', 'a;rm.tex']) assert.throws(() => cleanTexPath(bad), KeyError, bad);
	assert.throws(() => buildTexOptions('p.pdf', '', ''), KeyError);
	assert.throws(() => buildTexOptions('p.tex', '', 'pdftex-evil'), KeyError);
});

test('a TeX job is queued with a signed ticket that names its input', async () => {
	const { db, bucket, objects } = await setup();
	const id = await queueTex(db, bucket);
	const row = await db.prepare('SELECT ticket, status FROM studio_jobs WHERE id = ?').bind(id).first<{ ticket: string; status: string }>();
	const t = JSON.parse(row!.ticket) as Ticket;
	assert.equal(row!.status, 'queued');
	assert.ok(await verifyTicket(t, SECRET));
	assert.equal(t.type, 'tex');
	assert.equal(t.input.bytes, 11);
	assert.equal(t.input.sha256.length, 64);
	assert.deepEqual(t.limits, RUNNER_TYPES.tex);
	assert.equal(t.caller.kind, 'owner');
	assert.ok(objects.has(t.input.r2_key));
	await assert.rejects(
		queueJob(db, bucket, { ownerId: 'owner', key: null, op: 'tex', name: 'a.tex', mime: '', options: {}, saveFolderId: null }, new ArrayBuffer(1), NOW),
		(e: unknown) => e instanceof KeyError && e.status === 503,
		'no RUNNER_SECRET, no TeX'
	);
});

test('claims: one runner wins, unknown types get nothing, old-poller jobs are left alone', async () => {
	const { db, bucket } = await setup();
	const id = await queueTex(db, bucket);
	await db.prepare("INSERT INTO studio_jobs (id, filename, mime_type, input_r2_key, status, created_at, updated_at, op) VALUES ('old', 'a.mp3', 'audio/mpeg', 'k', 'queued', 1, 1, 'convert')").run();
	assert.equal(await claimJob(db, 'rig', ['train'], NOW), null);
	const [a, b] = await Promise.all([claimJob(db, 'rig', ['tex'], NOW), claimJob(db, 'laptop', ['tex'], NOW)]);
	const winners = [a, b].filter(Boolean);
	assert.equal(winners.length, 1);
	assert.equal(winners[0]!.job.id, id);
	assert.ok(await verifyTicket(winners[0]!.ticket, SECRET));
	assert.equal((await db.prepare("SELECT status FROM studio_jobs WHERE id = 'old'").first<{ status: string }>())?.status, 'queued');
});

test('a stuck job goes back to the queue, then fails after too many attempts', async () => {
	const { db, bucket } = await setup();
	const id = await queueTex(db, bucket);
	let t = NOW;
	for (let i = 1; i <= MAX_ATTEMPTS; i++) {
		const c = await claimJob(db, `r${i}`, ['tex'], t);
		assert.equal(c?.job.id, id, `attempt ${i}`);
		t += RUNNER_TYPES.tex.max_seconds * 1000 + CLAIM_GRACE_MS + 1;
	}
	assert.equal(await claimJob(db, 'r9', ['tex'], t), null);
	const row = await db.prepare('SELECT status, summary_json FROM studio_jobs WHERE id = ?').bind(id).first<{ status: string; summary_json: string }>();
	assert.equal(row?.status, 'error');
	assert.match(row!.summary_json, /did not finish/);
});

test('only the claiming runner can complete or fail a job; results save like other Studio jobs', async () => {
	const { db, bucket, objects } = await setup();
	const key = await getKey(db, (await createKey(db, 'owner', parseKeyOptions({ target_id: 'docs', tex: true, add: true, max_file_mb: 10 }), NOW)).token);
	const id = await queueTex(db, bucket, { key, save: 'docs' });
	const t = JSON.parse((await db.prepare('SELECT ticket FROM studio_jobs WHERE id = ?').bind(id).first<{ ticket: string }>())!.ticket) as Ticket;
	assert.equal(t.caller.kind, 'key');
	assert.equal(t.caller.ref.length, 8);
	await claimJob(db, 'rig', ['tex'], NOW);
	const pdf = { name: 'paper.pdf', mime: 'application/pdf' };
	await assert.rejects(storeOutput(db, bucket, id, 'laptop', new ArrayBuffer(2048), 'application/pdf'), /not running on this runner/);
	await assert.rejects(completeJob(db, bucket, id, 'rig', pdf, {}, NOW), /Upload the output first/);
	await storeOutput(db, bucket, id, 'rig', new ArrayBuffer(2048), 'application/pdf');
	await assert.rejects(completeJob(db, bucket, id, 'laptop', pdf, {}, NOW), /not running on this runner/);
	await assert.rejects(failJob(db, id, 'laptop', 'x', '', NOW), /not running on this runner/);
	const saved = await completeJob(db, bucket, id, 'rig', pdf, { log: 'Output written on paper.pdf' }, NOW + 5);
	assert.ok(saved?.savedFileId);
	const file = await db.prepare('SELECT name, folder_id, mime_type FROM drive_files WHERE id = ?').bind(saved!.savedFileId).first();
	assert.deepEqual(file, { name: 'paper.pdf', folder_id: 'docs', mime_type: 'application/pdf' });
	assert.ok(objects.has(`studio-jobs/${id}/out`));
	const view = jobView(await getJob(db, id, 'owner', key), '/studio/api', '');
	assert.equal(view.status, 'converted');
	assert.equal(view.log, 'Output written on paper.pdf');
	await assert.rejects(completeJob(db, bucket, id, 'rig', pdf, {}, NOW), /not running/, 'cannot complete twice');

	const tooBig = await queueTex(db, bucket);
	await claimJob(db, 'rig', ['tex'], NOW);
	await assert.rejects(storeOutput(db, bucket, tooBig, 'rig', new ArrayBuffer(RUNNER_TYPES.tex.max_output_bytes + 1), 'application/pdf'), /size limit/);
	await failJob(db, tooBig, 'rig', 'LaTeX Error: File `x.sty` not found', 'full log…', NOW);
	const failed = jobView(await getJob(db, tooBig, 'owner', null), '', '');
	assert.equal(failed.status, 'error');
	assert.match(failed.error, /x\.sty/);
	assert.equal(failed.log, 'full log…');
});
