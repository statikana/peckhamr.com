import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAlerts, findProblems, nextAlerts, readAlerts, type OpenProblem } from './alerts.ts';
import { openSqlite } from '../platform/sqlite.ts';
import type { RigStatus } from './status.ts';
import { b64url, savePushSubscription } from '../platform/webPush.ts';

const T0 = 1_800_000_000_000;
const MIN = 60_000;
const GB = 1024 ** 3;

const healthy = (now: number, more: Partial<RigStatus> = {}): RigStatus => ({
	updated_at: now,
	gpu: { name: 'RTX 4090', util: 100, mem_used_mb: 1, mem_total_mb: 2, temp_c: 72, power_w: 400 },
	disks: [{ mount: '/', size: 1000 * GB, used: 500 * GB, avail: 480 * GB }],
	services: { peckhamr: 'active', ollama: 'active' },
	temps: { cpu: 80, nvme: 60, hdd: 30 },
	failed_units: [],
	disk_health: [{ name: 'The main disk', ok: true, detail: '' }],
	...more
});
const goodNight = (now: number) => ({ at: now - 3_600_000, ok: true, steps: [{ step: 'backup', ok: true }] });
const keys = (rig: RigStatus | null, open?: Set<string>) => findProblems(rig, goodNight(T0), T0, open).map((p) => p.key);

/** Runs a minute at a time; `at(minute)` is the rig then. Returns "minute title" for each message. */
function play(minutes: number, at: (m: number) => RigStatus) {
	let state: OpenProblem[] = [];
	const said: string[] = [];
	for (let m = 0; m < minutes; m++) {
		const now = T0 + m * MIN;
		const announced = new Set(state.filter((p) => p.notified).map((p) => p.key));
		const r = nextAlerts(state, findProblems(at(m), goodNight(now), now, announced), now);
		state = r.state;
		for (const s of r.send) {
			said.push(`${m} ${s.msg.title}`);
			const open = state.find((p) => p.key === s.key);
			if (open) open.notified = now;
		}
	}
	return said;
}

test('a healthy rig has no problems, and one that can’t see a part of itself says which', () => {
	assert.deepEqual(keys(healthy(T0)), []);
	const blind = (more: Partial<RigStatus>) => findProblems(healthy(T0, more), goodNight(T0), T0).map((p) => p.title);
	assert.deepEqual(blind({ disk_health: [] }), ["The rig can't tell how healthy its drives are"]);
	assert.deepEqual(blind({ gpu: null, temps: { cpu: null, nvme: 50, hdd: null } }), ["The rig can't tell its temperatures, or how the graphics card is"]);
	assert.equal(findProblems({ updated_at: T0 }, goodNight(T0), T0)[0].title.split(',').length, 6);
	assert.deepEqual(play(60, (m) => healthy(T0 + m * MIN, m < 20 ? { gpu: null } : {})), [], 'a driver that restarts is no news');
});

test('each kind of problem is found', () => {
	const rig = healthy(T0, {
		gpu: { name: 'RTX 4090', util: 100, mem_used_mb: 1, mem_total_mb: 2, temp_c: 90, power_w: 400 },
		disks: [{ mount: '/', size: 1000 * GB, used: 930 * GB, avail: 40 * GB }],
		services: { peckhamr: 'active', 'rig-runner': 'failed', searx: 'activating' },
		temps: { cpu: 89, nvme: 85, hdd: null },
		failed_units: ['rig-runner', 'btrbk-cosmo'],
		disk_health: [{ name: 'The main disk', ok: false, detail: '3 read or write errors' }]
	});
	assert.deepEqual(keys(rig), ['disk:/', 'temp:gpu', 'temp:cpu', 'temp:nvme', 'service:rig-runner', 'service:searx', 'unit:btrbk-cosmo', 'health:The main disk']);
	assert.deepEqual(keys(null), ['report']);
	assert.deepEqual(keys(healthy(T0 - 20 * MIN)), ['report'], 'an old report says nothing about now');
});

test('an update that failed or needs an OK is reported; one on its way is not', () => {
	const titles = (status: NonNullable<RigStatus['site_update']>['status']) =>
		findProblems(healthy(T0, { site_update: { status, sha: 'abcdef1234', live: '', message: 'why', at: T0 } }), goodNight(T0), T0).map((p) => p.title);
	assert.deepEqual(titles('failed'), ["The site's new version abcdef1 isn't live"]);
	assert.deepEqual(titles('held'), ["The site's new version abcdef1 waits for you"]);
	for (const s of ['live', 'waiting', 'building', 'ci_failed', 'rolled_back'] as const) assert.deepEqual(titles(s), []);
});

test('a game stream stops local AI on purpose', () => {
	const off = { services: { ollama: 'inactive' }, failed_units: ['ollama-aliases'] };
	assert.deepEqual(keys(healthy(T0, { ...off, gpu_held: { by: 'game' } })), []);
	assert.deepEqual(keys(healthy(T0, off)), ['service:ollama', 'unit:ollama-aliases']);
});

test('nightly run: failures and three missed days are problems, one missed night is not', () => {
	const f = (m: Parameters<typeof findProblems>[1]) => findProblems(healthy(T0), m, T0).map((p) => p.title);
	assert.deepEqual(f({ at: T0, ok: false, steps: [{ step: 'backup_auth', ok: false, error: 'disk full' }] }), ['Nightly backup or cleanup failed']);
	assert.deepEqual(f({ ...goodNight(T0), at: T0 - 30 * 60 * MIN }), []);
	assert.deepEqual(f({ ...goodNight(T0), at: T0 - 73 * 60 * MIN }), ['No nightly backup for 3 days']);
	assert.deepEqual(f(null), []);
});

test('a restart during a deploy says nothing; a real stop is announced once and then over', () => {
	const down = (m: number) => healthy(T0 + m * MIN, { services: { peckhamr: 'active', 'rig-runner': 'inactive' } });
	const up = (m: number) => healthy(T0 + m * MIN);
	assert.deepEqual(play(30, (m) => (m === 3 || m === 4 ? down(m) : up(m))), []);
	assert.deepEqual(play(60, (m) => (m >= 3 && m < 20 ? down(m) : up(m))), ["8 rig-runner isn't running", "29 Over: rig-runner isn't running"]);
});

test('a service that keeps crashing and restarting is noticed, and does not flap', () => {
	const said = play(60, (m) => healthy(T0 + m * MIN, { services: { searx: m % 2 ? 'active' : 'activating' } }));
	assert.deepEqual(said, ["6 searx isn't running"]);
});

test('hovering around a limit gives one message, and a lasting problem one a day', () => {
	const disk = (m: number) => healthy(T0 + m * MIN, { disks: [{ mount: '/', size: 100 * GB, used: m % 40 < 20 ? 90 * GB : 89 * GB, avail: m % 40 < 20 ? 10 * GB : 11 * GB }] });
	assert.deepEqual(play(300, disk), ["5 The rig's main disk is 90% full"]);
	assert.equal(play(3 * 24 * 60, disk).length, 3);
});

test('checkAlerts sends to signed-up devices, remembers it, and retries while nobody can be reached', async () => {
	const db = openSqlite(':memory:', { migrate: ['drive'] });
	const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
	const p256dh = b64url((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
	const auth = b64url(crypto.getRandomValues(new Uint8Array(16)));
	const failing = (now: number) => healthy(now, { disk_health: [{ name: 'The main disk', ok: false, detail: '3 read or write errors' }] });
	const urgency: string[] = [];
	let online = false;
	const push = async (_url: string, init: RequestInit) => {
		if (!online) throw new Error('offline');
		urgency.push((init.headers as Record<string, string>).Urgency);
		return new Response(null, { status: 201 });
	};
	const minute = (m: number) => checkAlerts(db, failing(T0 + m * MIN), goodNight(T0), T0 + m * MIN, push);

	assert.equal((await minute(0)).sent, 0, 'no device yet');
	await savePushSubscription(db, 'usr_owner', { endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh, auth } }, 'Android Chrome', T0);
	assert.equal((await minute(1)).sent, 0, 'offline');
	assert.equal((await readAlerts(db))[0].notified, 0);
	online = true;
	assert.equal((await minute(2)).sent, 1);
	assert.equal((await minute(3)).sent, 0, 'only once');
	assert.deepEqual(urgency, ['high']);
	assert.equal((await readAlerts(db))[0].notified, T0 + 2 * MIN);
	db.close();
});

test('something the site does by itself that keeps failing is a problem, one that failed and recovered is not', () => {
	const task = { every: 1, ran: T0, ok: 0, took: 1, running: false };
	const found = findProblems(healthy(T0), goodNight(T0), T0, new Set(), { tasks: [{ ...task, name: 'Class notes', error: 'no folder', failing: T0 - 1000 }, { ...task, name: 'Fine', error: '', failing: 0 }] });
	assert.deepEqual(found.map((p) => [p.key, p.after]), [['task:Class notes', 60 * 60_000]]);
});
