import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { actions } from '../../../routes/status/runs/+page.server.ts';
import { GET } from '../../../routes/status/runs/live/+server.ts';
import { createSession } from '../auth/auth.ts';
import { OWNER_USER_ID } from '../auth/owner.ts';
import { addOwnerToken } from '../auth/testToken.ts';
import { CosmoStore, CosmoTree } from '../cosmo/tree.ts';
import { sha256Hex } from '../platform/crypto.ts';
import { replaceServices } from '../platform/services.ts';
import { openSqlite, type SqliteDatabase } from '../platform/sqlite.ts';
import { batchMay, isNight, live, makeWay, mayRun, readOutput, readScripts, tellWhenOver } from './runs.ts';

const DAY = Date.parse('2026-12-26T18:00:00Z');
const NIGHT = Date.parse('2026-12-27T09:00:00Z'); // 4 in the morning in Michigan
const HUB = 'https://rig.example.ts.net:8443';
let dir: string, site: SqliteDatabase, cosmo: CosmoTree, key: string;

before(async () => {
	dir = mkdtempSync(join(tmpdir(), 'runs-'));
	for (const d of ['state', 'ask']) mkdirSync(join(dir, d));
	writeFileSync(join(dir, 'owner'), 'ryan@example.com');
	Object.assign(process.env, { TAILNET_OWNER_FILE: join(dir, 'owner'), RIG_TAILNET_URL: HUB });
	site = openSqlite(':memory:', { migrate: ['auth', 'drive'] });
	const files = new CosmoStore(join(dir, 'files'), join(dir, 'cosmo'));
	cosmo = new CosmoTree(join(dir, 'cosmo'), site, files, OWNER_USER_ID);
	replaceServices({ site, files, cosmo, env: { RIG_RUNS_STATE: join(dir, 'state'), RIG_RUNS_ASK: join(dir, 'ask') } });
	key = await addOwnerToken(site, 'pk_owner_key_for_tests');
});
after(() => (replaceServices(null), site.close(), rmSync(dir, { recursive: true })));
beforeEach(() => readdirSync(join(dir, 'ask')).forEach((f) => rmSync(join(dir, 'ask', f))));

const say = (runs: unknown[], every = {}) => writeFileSync(join(dir, 'state/state.json'), JSON.stringify({ runs, every }));
const run = (more = {}) => ({ id: 'abc123', run: 'Train', gpu: true, steps_aside: true, state: 'running', why: '', asked: 1, started: 1, ended: 0, starts: 1, exit: null, ...more });
const TAILNET = { 'x-peckhamr-via': 'tailnet', 'x-peckhamr-host': 'rig.example.ts.net:8443' };
const mine = { ...TAILNET, 'tailscale-user-login': 'ryan@example.com', origin: HUB };

test('only one of Ryan’s devices, over Tailscale, can start anything', async () => {
	const { token } = await createSession(site, OWNER_USER_ID, 'Phone');
	const post = (headers: Record<string, string>, action: keyof typeof actions, form: Record<string, string>) =>
		(actions[action] as (e: unknown) => Promise<unknown>)({ request: new Request(`${HUB}/status/runs/`, { method: 'POST', headers, body: new URLSearchParams(form) }) });
	const cookie = `peckhamr_session=${token}`;
	for (const [who, headers] of Object.entries<Record<string, string>>({
		nobody: {},
		'signed in at peckhamr.com': { cookie, 'x-peckhamr-via': 'edge' },
		'signed in over Tailscale, on somebody else’s device': { ...TAILNET, cookie, 'tailscale-user-login': 'friend@example.com' },
		'his key': { 'X-Auth-Key': key, ...mine },
		'another website in his browser': { ...mine, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }
	})) {
		assert.equal(await mayRun(new Request(HUB, { headers })), false, who);
		await assert.rejects(post(headers, 'command', { name: 'reboot' }), (e: any) => e.status === 403, who);
		await assert.rejects((GET as (e: unknown) => Promise<Response>)({ request: new Request(HUB, { headers }), url: new URL(HUB) }), (e: any) => e.status === 403, who);
	}
	assert.deepEqual(readdirSync(join(dir, 'ask')), []);

	await post(mine, 'start', { run: 'Train', sha256: 'x', gpu: 'on', every: 'day' });
	await assert.rejects(post(mine, 'command', { name: 'rm' }), (e: any) => e.status === 400);
	const asked = readdirSync(join(dir, 'ask'));
	assert.equal(asked.length, 1);
	assert.deepEqual(JSON.parse(readFileSync(join(dir, 'ask', asked[0]), 'utf8')), { do: 'start', run: 'Train', sha256: 'x', gpu: true, steps_aside: false, every: 'day' });
});

test('the scripts are the folders in Runs that have one', async () => {
	const put = (path: string, text: string) => (mkdirSync(join(dir, 'cosmo', path, '..'), { recursive: true }), writeFileSync(join(dir, 'cosmo', path), text));
	await cosmo.sync();
	put('Runs/Train/run.py', 'print("é")');
	put('Runs/Train/data.txt', 'x');
	put('Runs/Both/run.py', 'py');
	put('Runs/Both/run.sh', 'sh');
	put('Runs/Nothing/notes.md', 'x');
	put('Runs/run.sh', 'not in a folder');
	put('Other/Runs/Deep/run.sh', 'not at the top');
	await cosmo.sync();
	const all = await readScripts({ Train: { every: 'day', last: 1 } });
	assert.deepEqual(all.map((s) => [s.name, s.file, s.text, s.every?.every]), [['Both', 'run.sh', 'sh', undefined], ['Train', 'run.py', 'print("é")', 'day']]);
	assert.equal(all[1].sha256, await sha256Hex('print("é")'));
});

test('output comes in pieces, never in half letters', async () => {
	const log = join(dir, 'state/abc123.log');
	const e = Buffer.from('é');
	writeFileSync(log, Buffer.concat([Buffer.from('caf'), e.subarray(0, 1)]));
	const first = await readOutput('abc123', 0);
	assert.deepEqual(first, { text: 'caf', at: 3 });
	appendFileSync(log, e.subarray(1));
	assert.deepEqual(await readOutput('abc123', first.at), { text: 'é', at: 5 }, 'also when it’s the last thing said');
	writeFileSync(log, 'cut'); // the rig threw away the beginning
	assert.deepEqual(await readOutput('abc123', 5), { text: 'cut', at: 3 });
	for (const id of ['../owner', 'nope00', '']) assert.deepEqual(await readOutput(id, 0), { text: '', at: 0 });
});

test('live: the state and the words as they come, until somebody leaves', async () => {
	say([run()]);
	writeFileSync(join(dir, 'state/abc123.log'), 'one\n');
	const stop = new AbortController();
	const reader = live('abc123', stop.signal, 10).pipeThrough(new TextDecoderStream() as unknown as TransformStream<Uint8Array, string>).getReader();
	let got = '';
	const until = async (what: RegExp) => {
		while (!what.test(got)) got += (await reader.read()).value ?? '';
	};
	await until(/event: state\ndata: .*"running"[\s\S]*event: text\ndata: \{"text":"one\\n","fresh":true\}/);
	appendFileSync(join(dir, 'state/abc123.log'), 'two\n');
	await until(/\{"text":"two\\n","fresh":false\}/);
	say([run({ state: 'done', ended: 2 })]);
	await until(/"done"/);
	stop.abort();
	while (!(await reader.read()).done);
});

test('a long run makes way for what he asked for, and holds up batches until night', async () => {
	assert.deepEqual([isNight(DAY), isNight(NIGHT)], [false, true]);
	const wanted = () => existsSync(join(dir, 'ask/wanted'));
	const job = (id: string, op: string, batch: number) => site.prepare("INSERT INTO studio_jobs (id, filename, mime_type, options_json, input_r2_key, op, status, ticket, batch, created_at, updated_at) VALUES (?, 'x', '', '{}', '', ?, 'queued', 'signed', ?, 1, 1)").bind(id, op, batch).run();

	say([run({ state: 'done' }), run({ gpu: false }), run({ state: 'paused' })]);
	assert.equal(await batchMay(DAY), true, 'nothing long is on the GPU');
	say([run()]);
	assert.deepEqual([await batchMay(DAY), await batchMay(NIGHT)], [false, true]);

	await job('tex', 'tex', 0);
	await job('batch', 'lecture_notes', 1);
	assert.equal(await makeWay(site, DAY), false);
	assert.equal(wanted(), false);
	assert.equal(await makeWay(site, NIGHT), true);
	rmSync(join(dir, 'ask/wanted'));
	await job('mine', 'transcribe', 0);
	assert.equal(await makeWay(site, DAY), true);
	assert.equal(await makeWay(site, DAY + 5000), true, 'and again, for as long as it takes');
	assert.equal(wanted(), true);
});

test('his phone hears once when something long is over', async () => {
	const told: string[] = [];
	const tell = (async (_db: unknown, _id: unknown, m: { title: string }) => void told.push(m.title)) as unknown as Parameters<typeof tellWhenOver>[3];
	const t = Math.floor(DAY / 1000);
	say([run({ state: 'done', started: t - 9000, ended: t - 100 })]);
	await tellWhenOver(site, OWNER_USER_ID, DAY, tell);
	assert.deepEqual(told, [], 'what was over before anybody listened');
	say([run({ id: 'a', state: 'done', started: t - 900, ended: t + 10 }), run({ id: 'b', run: 'Quick', state: 'done', started: t, ended: t + 11 }), run({ id: 'c', run: 'Bad', state: 'failed', started: t, ended: t + 12 }), run({ id: 'd', run: 'Mine', state: 'stopped', started: 1, ended: t + 13 })]);
	await tellWhenOver(site, OWNER_USER_ID, DAY + 20_000, tell);
	await tellWhenOver(site, OWNER_USER_ID, DAY + 25_000, tell);
	assert.deepEqual(told, ['Train is done', 'Bad failed']);
});
