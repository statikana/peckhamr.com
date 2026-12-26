/**
 * Ryan's own scripts, and a few commands for the rig. A script is a folder in Cosmo, Runs/<name>/, with
 * a run.sh or run.py. The rig starts it in a sandbox and says who gets the GPU first
 * (~/nixos/modules/rig/runs/rig_runs.py): this only asks, by leaving a file, and reads what it says.
 *
 * Whoever may use this can run things on the rig, so a sign-in isn't enough: it takes one of Ryan's
 * devices, over Tailscale (`mayRun`).
 */
import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, rename, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveAuth } from '../auth/auth.ts';
import { viaOf } from '../auth/door.ts';
import { env, services } from '../platform/services.ts';
import { notifyOwner } from '../platform/webPush.ts';

export const COMMANDS = {
	'restart-site': 'This site',
	'restart-magic': 'Magic',
	'restart-courses': 'Course planner',
	'restart-ai': 'Local AI (also clears the GPU)',
	'restart-chat': 'Chat',
	'restart-jobs': 'Jobs (TeX, media, notes)',
	reboot: 'The whole rig'
} as const;
export type Command = keyof typeof COMMANDS;

export interface Run {
	id: string;
	run: string;
	gpu: boolean;
	/** Makes way for what he asks for by hand. For a game it always does. */
	steps_aside: boolean;
	state: 'waiting' | 'running' | 'aside' | 'paused' | 'done' | 'failed' | 'stopped';
	why: string;
	/** Seconds. */
	asked: number;
	started: number;
	ended: number;
	starts: number;
	exit: number | null;
}
interface Every {
	every: 'hour' | 'day';
	last: number;
	/** The script isn't the one he started any more, so it doesn't run. */
	changed?: boolean;
}
export interface Script {
	name: string;
	file: string;
	text: string;
	sha256: string;
	changed_at: number;
	folder_id: string;
	every: Every | null;
}

const stateDir = () => env('RIG_RUNS_STATE') || '/var/lib/rig-runs';
const askDir = () => env('RIG_RUNS_ASK') || '/run/rig-runs/ask';
const OPEN = new Set<Run['state']>(['waiting', 'running', 'aside', 'paused']);
export const isOpen = (r: Pick<Run, 'state'>) => OPEN.has(r.state);

export async function mayRun(request: Request): Promise<boolean> {
	const auth = await resolveAuth(request).catch(() => null);
	if (!auth?.isOwner) return false;
	return auth.authMethod === 'tailscale' || (process.env.RIG_ACCESS_LOCAL === '1' && viaOf(request) === 'tailnet' && auth.authMethod === 'session');
}

export async function readRuns(): Promise<{ runs: Run[]; every: Record<string, Every> }> {
	const said = await readFile(join(stateDir(), 'state.json'), 'utf8').then((s) => JSON.parse(s) as { runs?: Run[]; every?: Record<string, Every> }, () => ({}) as { runs?: Run[]; every?: Record<string, Every> });
	return { runs: said.runs ?? [], every: said.every ?? {} };
}

/** What there is to start: the folders in Runs with a script in them, and what each script says. */
export async function readScripts(every: Record<string, Every>): Promise<Script[]> {
	const { site, files } = services();
	const { results } = await site
		.prepare(
			`SELECT d.id AS folder_id, d.name, f.name AS file, f.r2_key, f.updated_at FROM drive_folders d JOIN drive_folders top ON top.id = d.parent_id JOIN drive_files f ON f.folder_id = d.id
			 WHERE top.parent_id = '' AND top.name = 'Runs' AND top.trashed_at = 0 AND d.trashed_at = 0 AND f.trashed_at = 0 AND f.name IN ('run.sh', 'run.py') ORDER BY d.name, f.name DESC`
		)
		.all<{ folder_id: string; name: string; file: string; r2_key: string; updated_at: number }>();
	const out = new Map<string, Script>();
	for (const r of results) {
		if (out.has(r.name)) continue; // run.sh comes first
		const bytes = Buffer.from((await (await files.get(r.r2_key))?.arrayBuffer()) ?? new ArrayBuffer(0));
		out.set(r.name, { name: r.name, file: r.file, text: bytes.toString('utf8').slice(0, 100_000), sha256: createHash('sha256').update(bytes).digest('hex'), changed_at: r.updated_at, folder_id: r.folder_id, every: every[r.name] ?? null });
	}
	return [...out.values()];
}

type Ask =
	| { do: 'start'; run: string; sha256: string; gpu: boolean; steps_aside: boolean; every: string }
	| { do: 'stop' | 'pause' | 'go_on'; id: string }
	| { do: 'forget'; run: string }
	| { do: 'command'; name: Command };

/** The rig looks every second, and checks everything for itself. */
export async function askRig(ask: Ask): Promise<void> {
	const name = join(askDir(), `${Date.now()}-${randomUUID()}`);
	await writeFile(`${name}.new`, JSON.stringify(ask));
	await rename(`${name}.new`, `${name}.json`);
}

/** How much of `buffer` is whole letters: the last one may only be half written. */
function wholeLetters(buffer: Buffer, length: number): number {
	let lead = length - 1;
	while (lead >= 0 && length - lead < 4 && (buffer[lead] & 0xc0) === 0x80) lead--;
	const b = buffer[lead] ?? 0;
	const needs = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1;
	return needs > length - lead ? Math.max(lead, 0) : length;
}

/** What a run has said from `at` on, and where that ends. A run that says a lot starts near the end. */
export async function readOutput(id: string, at: number): Promise<{ text: string; at: number }> {
	if (!/^[0-9a-z]{6,20}$/.test(id)) return { text: '', at: 0 };
	const file = await open(join(stateDir(), `${id}.log`)).catch(() => null);
	if (!file) return { text: '', at: 0 };
	try {
		const { size } = await file.stat();
		// Shorter than it was: the rig cut off the beginning.
		const from = Math.max(at > size ? 0 : at, size - 200_000);
		const { bytesRead, buffer } = await file.read(Buffer.alloc(size - from), 0, size - from, from);
		const end = wholeLetters(buffer, bytesRead);
		return { text: buffer.toString('utf8', 0, end), at: from + end };
	} finally {
		await file.close();
	}
}

/** As it happens: `state` whenever any run changes, `text` as the run `id` says something. */
export function live(id: string, signal: AbortSignal, everyMs = 1000): ReadableStream<Uint8Array> {
	const enc = new TextEncoder();
	let timer: ReturnType<typeof setTimeout>;
	let [seen, at, quiet, over] = ['', 0, 0, false];
	return new ReadableStream({
		start(c) {
			const stop = () => {
				over = true;
				clearTimeout(timer);
				try {
					c.close();
				} catch {
					// closed from the other side
				}
			};
			signal.addEventListener('abort', stop, { once: true });
			const send = (event: string, data: unknown) => c.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
			const look = async () => {
				try {
					const stamp = await stat(join(stateDir(), 'state.json')).then((s) => `${s.mtimeMs} ${s.size}`, () => '');
					const said = id ? await readOutput(id, at) : null;
					if (over) return;
					if (stamp !== seen) send('state', (await readRuns()).runs);
					if (said?.text) send('text', { text: said.text, fresh: said.at < at || at === 0 });
					if (said) at = said.at;
					// Now and then something, so nothing in between takes it for dead.
					if (stamp === seen && !said?.text && ++quiet % 20 === 0) c.enqueue(enc.encode(': still here\n\n'));
					seen = stamp;
				} catch (err) {
					if (!over) console.error('[runs]', err);
				}
				if (!over) timer = setTimeout(look, everyMs);
			};
			void look();
		},
		cancel() {
			over = true;
			clearTimeout(timer);
		}
	});
}

// ---- the queue of jobs and the long runs share the card ----

/** New lectures and reading for Ask wait for the night while a long run is on. */
export const isNight = (now: number) => {
	const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Detroit', hour: 'numeric', hourCycle: 'h23' }).format(now));
	return hour >= 3 && hour < 6;
};

/** May jobs of a batch start now? */
export async function batchMay(now: number): Promise<boolean> {
	return isNight(now) || !(await readRuns()).runs.some((r) => r.gpu && isOpen(r) && r.state !== 'paused');
}

/** Asks a long run to make way while something waits that he asked for by hand, or at night anything. */
export async function makeWay(db: Database, now: number): Promise<boolean> {
	if (!(await readRuns()).runs.some((r) => r.gpu && isOpen(r) && r.state !== 'paused')) return false;
	const waits = await db
		.prepare("SELECT 1 AS x FROM studio_jobs WHERE status IN ('queued', 'running') AND op <> 'tex' AND ticket <> '' AND (batch = 0 OR ?) LIMIT 1")
		.bind(isNight(now) ? 1 : 0)
		.first();
	if (!waits) return false;
	const wanted = join(askDir(), 'wanted');
	await utimes(wanted, now / 1000, now / 1000).catch(() => writeFile(wanted, ''));
	return true;
}

const LONG_S = 120;

/** Tells his phone when a run that took a while is over. Remembers how far it got. */
export async function tellWhenOver(db: Database, ownerId: string, now: number, tell: typeof notifyOwner = notifyOwner): Promise<string[]> {
	const { runs } = await readRuns();
	const row = await db.prepare("SELECT value FROM device_state WHERE key = 'runs_told'").first<{ value: string }>();
	const told = row ? Number(row.value) : Math.floor(now / 1000);
	const over = runs.filter((r) => !isOpen(r) && r.ended > told);
	if (over.length || !row) {
		await db
			.prepare("INSERT INTO device_state (key, value, updated_at) VALUES ('runs_told', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
			.bind(String(Math.max(told, ...over.map((r) => r.ended))), now)
			.run();
	}
	const say = over.filter((r) => r.state !== 'stopped' && (r.state === 'failed' || r.ended - r.started >= LONG_S));
	for (const r of say) await tell(db, ownerId, { title: r.state === 'done' ? `${r.run} is done` : `${r.run} failed`, body: r.why || 'What it said is in its folder, output.txt.', url: '/status/runs/' });
	return say.map((r) => r.run);
}
