/**
 * The owner's status page (/status): how the rig and the site are doing.
 *
 * Two sources:
 *   - the rig itself: a root timer on the rig (~/nixos/modules/rig/status.nix) writes GPU, disk,
 *     memory, load and service states to $RIG_STATUS_FILE (/run/rig-status/status.json) every
 *     30 s, because the site's sandbox can't see the GPU or other services;
 *   - what the site knows: Ollama's loaded models (its local API), the rig runner's and the
 *     laptop's last check-ins, Studio jobs, the last nightly maintenance run, database sizes
 *     and the deployed version.
 * Every part is optional: a missing source shows up as null, never as an error page.
 */
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { readAlerts, type OpenProblem } from './alerts.ts';
import { getDriveBucket, getDriveDb, getEnvVar } from './cf.ts';
import { dataDir } from './platform.ts';

export interface RigStatus {
	updated_at: number;
	hostname?: string;
	uptime_s?: number;
	load?: [number, number, number];
	mem?: { total: number; available: number };
	gpu?: { name: string; util: number; mem_used_mb: number; mem_total_mb: number; temp_c: number; power_w: number } | null;
	disks?: Array<{ mount: string; size: number; used: number; avail: number }>;
	streaming?: boolean;
	services?: Record<string, string>;
	/** °C; null when it can't be read (a sleeping hard disk isn't woken for it). */
	temps?: { cpu: number | null; nvme: number | null; hdd: number | null };
	/** systemd units in the failed state. */
	failed_units?: string[];
	/** What the site's updater did last (~/nixos/modules/rig/peckhamr_deploy.py). `sha` is the newest version it knows. */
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
	laptop: { last_seen: number; online: boolean } | null;
	jobs: { queued: number; running: number; last24h: Array<{ op: string; status: string; n: number }> };
	maintenance: { at: number; ok: boolean; steps: Array<{ step: string; ok: boolean; error?: string }> } | null;
	databases: Array<{ name: string; bytes: number }>;
	/** Problems the owner has been told about, or would be with a device signed up. */
	alerts: OpenProblem[];
	site: { version: string; started_at: number; node: string };
}

const RUNNER_ONLINE_MS = 60_000;
const LAPTOP_ONLINE_MS = 45_000;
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

async function readOllama(platform: App.Platform | undefined): Promise<StatusReport['ollama']> {
	const base = getEnvVar(platform, 'OLLAMA_URL') || 'http://127.0.0.1:11434';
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

async function readDeviceState(db: D1Database | undefined, now: number) {
	if (!db) return { runner: null, laptop: null };
	const rows = await db
		.prepare("SELECT key, value, updated_at FROM device_state WHERE key IN ('runner_last_seen', 'last_heartbeat')")
		.all<{ key: string; value: string; updated_at: number }>()
		.catch(() => ({ results: [] as Array<{ key: string; value: string; updated_at: number }> }));
	let runner: StatusReport['runner'] = null;
	let laptop: StatusReport['laptop'] = null;
	for (const r of rows.results || []) {
		if (r.key === 'runner_last_seen') {
			const lastSeen = Number(r.updated_at || 0);
			runner = { name: String(r.value || '').split('@')[0] || 'runner', last_seen: lastSeen, online: now - lastSeen < RUNNER_ONLINE_MS };
		} else {
			const lastSeen = Number(r.value || 0);
			laptop = { last_seen: lastSeen, online: now - lastSeen < LAPTOP_ONLINE_MS };
		}
	}
	return { runner, laptop };
}

async function readJobs(db: D1Database | undefined, now: number): Promise<StatusReport['jobs']> {
	const empty = { queued: 0, running: 0, last24h: [] };
	if (!db) return empty;
	try {
		const [open, recent] = await Promise.all([
			db
				.prepare("SELECT status, COUNT(*) AS n FROM studio_jobs WHERE status IN ('queued', 'running') GROUP BY status")
				.all<{ status: string; n: number }>(),
			db
				.prepare('SELECT op, status, COUNT(*) AS n FROM studio_jobs WHERE created_at > ? GROUP BY op, status ORDER BY n DESC')
				.bind(now - 86_400_000)
				.all<{ op: string; status: string; n: number }>()
		]);
		const count = (s: string) => Number(open.results.find((r) => r.status === s)?.n || 0);
		return {
			queued: count('queued'),
			running: count('running'),
			last24h: recent.results.map((r) => ({ op: String(r.op), status: String(r.status), n: Number(r.n) }))
		};
	} catch {
		return empty;
	}
}

export async function readMaintenance(platform: App.Platform | undefined): Promise<StatusReport['maintenance']> {
	try {
		const obj = await getDriveBucket(platform)?.get('_backups/last-run.json');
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
	for (const name of ['auth', 'drive', 'notes', 'magic']) {
		try {
			out.push({ name, bytes: (await stat(join(dataDir(), 'db', `${name}.sqlite`))).size });
		} catch {
			// not created yet
		}
	}
	return out;
}

export async function getStatus(platform: App.Platform | undefined, now = Date.now()): Promise<StatusReport> {
	const db = getDriveDb(platform);
	const [rig, ollama, devices, jobs, maintenance, databases, alerts] = await Promise.all([
		readRig(now),
		readOllama(platform),
		readDeviceState(db, now),
		readJobs(db, now),
		readMaintenance(platform),
		readDatabases(),
		readAlerts(db).catch(() => [])
	]);
	return {
		now,
		rig,
		ollama,
		...devices,
		jobs,
		maintenance,
		databases,
		alerts,
		site: {
			version: process.env.PECKHAMR_VERSION || 'dev',
			started_at: Math.round(now - process.uptime() * 1000),
			node: process.version
		}
	};
}
