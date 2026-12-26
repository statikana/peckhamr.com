/**
 * The owner's status page (/status): how the rig and the site are doing.
 *
 * Two sources:
 *   - the rig itself: a root timer on the rig (~/nixos/modules/rig/status/status.nix) writes GPU, disk,
 *     memory, load and service states to $RIG_STATUS_FILE (/run/rig-status/status.json) every
 *     30 s, because the site's sandbox can't see the GPU or other services;
 *   - what the site knows: Ollama's loaded models (its local API), the rig runner's last
 *     check-in, Studio jobs, the last nightly maintenance run, database sizes
 *     and the deployed version.
 * Every part is optional: a missing source shows up as null, never as an error page.
 */
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { readAlerts, type OpenProblem } from './alerts.ts';
import { readingProgress } from '../search/pages.ts';
import { readHold, readQueue, type GpuState } from '../runner/gpu.ts';
import { series, uptime, type Point, type Uptime } from './history.ts';
import { cost, wattsNow, type Watts } from './power.ts';
import { env, services } from '../platform/services.ts';
import { dataDir } from '../platform/platform.ts';
import { taskStates, type TaskState } from '../platform/tasks.ts';

export interface RigStatus {
	updated_at: number;
	hostname?: string;
	uptime_s?: number;
	load?: [number, number, number];
	mem?: { total: number; available: number };
	gpu?: { name: string; util: number; mem_used_mb: number; mem_total_mb: number; temp_c: number; power_w: number } | null;
	/** The processor's own draw, averaged since the report before. */
	cpu_w?: number | null;
	/** The last internet speed test (~/nixos/modules/rig/status/rig_speed.py), and how the other Tailscale devices are reached. */
	speed?: { at: number; down_mbps: number; up_mbps: number; ping_ms: number; jitter_ms: number; peers: Array<{ name: string; online: boolean; direct: boolean; relay: string }> } | null;
	disks?: Array<{ mount: string; size: number; used: number; avail: number }>;
	/** A game or a reservation has the GPU: local AI is stopped on purpose (gpu.ts has the details). */
	gpu_held?: { by: 'game' | 'reservation' } | null;
	services?: Record<string, string>;
	/** °C; null when it can't be read (a sleeping hard disk isn't woken for it). */
	temps?: { cpu: number | null; nvme: number | null; hdd: number | null };
	/** systemd units in the failed state. */
	failed_units?: string[];
	/** What the site's updater did last (~/nixos/modules/rig/site/peckhamr_deploy.py). `sha` is the newest version it knows. */
	site_update?: { status: 'live' | 'waiting' | 'ci_failed' | 'building' | 'held' | 'failed' | 'rolled_back'; sha: string; live: string; message: string; at: number } | null;
	/** The drives' own health data and btrfs's error counters. */
	disk_health?: Array<{ name: string; ok: boolean; detail: string }>;
}

export interface OllamaModel {
	name: string;
	size_vram: number;
	context_length: number;
	expires_at: string;
}

export interface StatusReport {
	now: number;
	rig: (RigStatus & { stale: boolean }) | null;
	ollama: { ok: boolean; models: OllamaModel[] };
	runner: { name: string; last_seen: number; online: boolean } | null;
	/** Who has the GPU and what waits for it. */
	gpu: GpuState;
	/** Reading every page of Cosmo's PDFs for Ask (search/pages.ts); null once that's done. */
	reading: Awaited<ReturnType<typeof readingProgress>>;
	/** Jobs of the last 24 hours, by kind and how they ended. */
	jobs: Array<{ op: string; status: string; n: number }>;
	maintenance: { at: number; ok: boolean; steps: Array<{ step: string; ok: boolean; error?: string }> } | null;
	databases: Array<{ name: string; bytes: number }>;
	power: {
		now: Watts;
		/** The last 24 hours, in five-minute steps. */
		day: Point[];
		/** The average draw over the last 30 days (or since readings began), and a month of it in dollars. */
		average: number | null;
		perMonth: number | null;
	};
	/** Internet speed tests of the last two weeks (Mbit/s, ms). */
	network: { down: Point[]; up: Point[]; ping: Point[] };
	/** Each service over the last 30 days. */
	uptime: Uptime[];
	/** Problems the owner has been told about, or would be with a device signed up. */
	alerts: OpenProblem[];
	/** API tokens and Cosmo links nobody has used for UNUSED_MS: candidates to revoke (Cosmo, Account). */
	unusedKeys: Array<{ kind: 'token' | 'link'; name: string; last_used_at: number; created_at: number }>;
	site: { version: string; started_at: number; node: string };
	/** What the site does by itself (platform/tasks.ts). */
	tasks: TaskState[];
}

const RUNNER_ONLINE_MS = 60_000;
export const UNUSED_MS = 30 * 24 * 3600 * 1000;

/** Keys nobody has used for a month (or ever, a month after they were made). Expired links don't count. */
export async function readUnusedKeys(db: Database, now: number): Promise<StatusReport['unusedKeys']> {
	const before = now - UNUSED_MS;
	const [tokens, links] = await Promise.all([
		db
			.prepare('SELECT name, last_used_at, created_at FROM api_tokens WHERE MAX(last_used_at, created_at) < ? ORDER BY created_at')
			.bind(before)
			.all<{ name: string; last_used_at: number; created_at: number }>(),
		db
			.prepare('SELECT label AS name, last_used_at, created_at FROM drive_keys WHERE MAX(last_used_at, created_at) < ? AND (expires_at = 0 OR expires_at > ?) ORDER BY created_at')
			.bind(before, now)
			.all<{ name: string; last_used_at: number; created_at: number }>()
	]);
	return [...tokens.results.map((r) => ({ kind: 'token' as const, ...r })), ...links.results.map((r) => ({ kind: 'link' as const, ...r, name: r.name || 'A link without a name' }))];
}
const RIG_STALE_MS = 2 * 60_000;

export async function readRig(now: number): Promise<StatusReport['rig']> {
	try {
		const path = process.env.RIG_STATUS_FILE || '/run/rig-status/status.json';
		const rig = JSON.parse(await readFile(path, 'utf8')) as RigStatus;
		return { ...rig, stale: now - Number(rig.updated_at || 0) > RIG_STALE_MS };
	} catch {
		return null;
	}
}

async function readOllama(): Promise<StatusReport['ollama']> {
	const base = env('OLLAMA_URL') || 'http://127.0.0.1:11434';
	try {
		const res = await fetch(`${base}/api/ps`, { signal: AbortSignal.timeout(1500) });
		if (!res.ok) return { ok: false, models: [] };
		const data = (await res.json()) as { models?: OllamaModel[] };
		return {
			ok: true,
			models: (data.models || []).map((m) => ({
				name: m.name,
				size_vram: Number(m.size_vram || 0),
				context_length: Number(m.context_length || 0),
				expires_at: String(m.expires_at || '')
			}))
		};
	} catch {
		return { ok: false, models: [] };
	}
}

async function readRunner(db: Database, now: number): Promise<StatusReport['runner']> {
	const row = await db.prepare("SELECT value, updated_at FROM device_state WHERE key = 'runner_last_seen'").first<{ value: string; updated_at: number }>().catch(() => null);
	if (!row) return null;
	return { name: row.value.split('@')[0] || 'runner', last_seen: row.updated_at, online: now - row.updated_at < RUNNER_ONLINE_MS };
}

async function readJobs(db: Database, now: number): Promise<StatusReport['jobs']> {
	const rows = await db
		.prepare('SELECT op, status, COUNT(*) AS n FROM studio_jobs WHERE created_at > ? GROUP BY op, status ORDER BY n DESC')
		.bind(now - 86_400_000)
		.all<{ op: string; status: string; n: number }>();
	return rows.results.map((r) => ({ op: String(r.op), status: String(r.status), n: Number(r.n) }));
}

async function readGpu(db: Database, now: number): Promise<GpuState> {
	const [hold, queue] = await Promise.all([readHold(now), readQueue(db, now)]);
	return { hold, ...queue };
}

export async function readMaintenance(): Promise<StatusReport['maintenance']> {
	try {
		const obj = await services().files?.get('backups/last-run.json');
		if (!obj) return null;
		// maintenance.ts: { ran_at: ISO date, results: [{ step, ok, detail }] }
		const run = JSON.parse(await obj.text()) as { ran_at?: string; results?: Array<{ step: string; ok: boolean; detail?: unknown }> };
		const steps = (run.results || []).map((r) => ({
			step: String(r.step),
			ok: !!r.ok,
			...(r.ok ? {} : { error: typeof r.detail === 'string' ? r.detail : JSON.stringify(r.detail ?? '') })
		}));
		return { at: run.ran_at ? Date.parse(run.ran_at) : obj.uploaded.getTime(), ok: steps.every((s) => s.ok), steps };
	} catch {
		return null;
	}
}

async function readDatabases(): Promise<StatusReport['databases']> {
	const out: StatusReport['databases'] = [];
	for (const name of ['site', 'index']) {
		try {
			out.push({ name, bytes: (await stat(join(dataDir(), 'db', `${name}.sqlite`))).size });
		} catch {
			// not created yet
		}
	}
	return out;
}

const DAY = 86_400_000;

async function readPower(db: Database, rig: RigStatus | null, now: number): Promise<StatusReport['power']> {
	const [day, month] = await Promise.all([series(db, 'power.total', 'm', now - DAY), series(db, 'power.total', 'h', now - 30 * DAY)]);
	// Every hour counts the same, however many of its minutes were written down.
	const average = month.length ? month.reduce((s, p) => s + p.avg, 0) / month.length : null;
	return { now: rig ? wattsNow(rig) : { gpu: null, cpu: null, total: null }, day, average, perMonth: average === null ? null : cost(average, 730) };
}

async function readNetwork(db: Database, now: number): Promise<StatusReport['network']> {
	const [down, up, ping] = await Promise.all(['net.down', 'net.up', 'net.ping'].map((m) => series(db, m, 'h', now - 14 * DAY)));
	return { down, up, ping };
}

export async function getStatus(now = Date.now()): Promise<StatusReport> {
	const db = services().site;
	const rig = await readRig(now);
	const [ollama, runner, gpu, reading, jobs, maintenance, databases, power, network, up, alerts, unusedKeys] = await Promise.all([
		readOllama(),
		readRunner(db, now),
		readGpu(db, now),
		readingProgress(services()).catch(() => null),
		readJobs(db, now),
		readMaintenance(),
		readDatabases(),
		readPower(db, rig, now),
		readNetwork(db, now),
		uptime(db, 30, now),
		readAlerts(db).catch(() => []),
		readUnusedKeys(db, now).catch(() => [])
	]);
	return {
		now,
		rig,
		ollama,
		runner,
		gpu,
		reading,
		jobs,
		maintenance,
		databases,
		power,
		network,
		uptime: up,
		alerts,
		unusedKeys,
		tasks: taskStates(),
		site: {
			version: process.env.PECKHAMR_VERSION || 'dev',
			started_at: Math.round(now - process.uptime() * 1000),
			node: process.version
		}
	};
}
