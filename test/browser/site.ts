/**
 * The built site (`npm run build` first) on a throwaway folder of made-up data, and a browser to walk
 * through it. Like on the rig it runs twice, the private one and the public one, with a door in front
 * that goes by the front door's rule (~/nixos/modules/rig/site/_front-door-caddyfile.nix). Nothing leaves this machine: every request to another address is stopped and written
 * down in `outside`, so a page that needs one shows up. The rig's model is played by the test, with `model`.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createDoor, request, type IncomingMessage } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { addOwnerToken } from '../../src/lib/server/auth/testToken.ts';
import { keepFileText } from '../../src/lib/server/cosmo/rows.ts';
import { openSqlite } from '../../src/lib/server/platform/sqlite.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
/** Silence. */
const wav = (seconds: number) => {
	const b = Buffer.alloc(44 + seconds * 8000, 128);
	b.write('RIFF', 0), b.writeUInt32LE(b.length - 8, 4), b.write('WAVEfmt ', 8), b.write('data', 36), b.writeUInt32LE(b.length - 44, 40);
	for (const [at, v] of [[16, 16], [24, 8000], [28, 8000]] as const) b.writeUInt32LE(v, at);
	for (const [at, v] of [[20, 1], [22, 1], [32, 1], [34, 8]] as const) b.writeUInt16LE(v, at);
	return b;
};
const FILES: Record<string, string | Buffer> = {
	'cosmo/Blog/First flight.md': '---\ntitle: It flew\npublished: 2026-01-02\nabout: [m-ast]\n---\nUp it went. ![](drone.png)',
	'cosmo/Blog/Idea.md': '---\ntitle: Half an idea\n---\nNot for anyone yet. ![](secret.png)',
	'cosmo/Blog/drone.png': PNG,
	'cosmo/Blog/secret.png': PNG,
	'cosmo/Class/plan.md': '# The plan\n\n- [ ] Water the *plants*\n\nWave speed is $c = 3$.\n',
	'cosmo/Class/table.csv': 'a,b\n1,2\n',
	'cosmo/Data/sweep.csv': `alpha,branch,count\n${[0, 1, 2, 3, 4, 5].map((a) => `${a},left,${a * 10}\n${a},right,${50 - a}`).join('\n')}\n`,
	'cosmo/Data/scores.csv': 'name,score\nAda,9\n"Peck, R",120\nBo,30\n',
	'cosmo/Data/settings.json': '{"id": 12345678901234567890, "deep": {"er": {"est": "found it"}}}',
	'cosmo/Data/talk.wav': wav(120),
	'cosmo/Data/hello.py': 'def hello():\n    return "<b>hi</b>"  # greet\n',
	'cosmo/Stats/2099-10-01 lecture.wav': wav(60),
	'cosmo/Stats/syllabus.txt': 'Midterm: October 15',
	'vault/classes/stats/mine.md': '# My own note\n\nBayes is mine.',
	'vault/classes/stats/out.md': '---\npublished: 2026-01-02\n---\n# A public note\n\nBayes for all. ![[seen.png]]',
	'vault/classes/stats/seen.png': PNG,
	'rig-map.json': JSON.stringify({
		at: Date.now() - 60_000,
		services: [
			{ name: 'magic', what: 'Commander at peckhamr.com/magic', kind: 'always', state: 'active', since: 1, user: 'magic', files: ['modules/rig/site/magic.nix'], ports: [{ port: 8787, reach: 'rig' }], may_reach: [] },
			{ name: 'open-webui', what: 'Chat with the local models', kind: 'always', state: 'failed', since: null, user: 'open-webui', files: [], ports: [{ port: 8080, reach: 'rig', address: 'https://rig.example.ts.net', root_only: true }], may_reach: null },
			{ name: 'vault-git', what: 'Save the vault to GitHub', kind: 'timer', state: 'inactive', since: null, user: 'vault', files: ['modules/rig/vault'], ports: [], may_reach: null, last: Date.now() - 600_000, next: Date.now() + 300_000 }
		],
		users: [{ name: 'magic', what: '', signs_in: false, key: false, groups: ['magic'], runs: ['magic'], may_reach: [], files: [] }],
		open_at_home: { tcp: [22], udp: [41641] },
		versions: [{ name: 'Magic', version: 'web 1234567, engine 7654321' }]
	})
};

const freePort = () =>
	new Promise<number>((done) => {
		const s = createServer().listen(0, '127.0.0.1', () => {
			const { port } = s.address() as { port: number };
			s.close(() => done(port));
		});
	});
const browserPath = () => process.env.CHROMIUM ?? ['/run/current-system/sw/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);

/** What the site asks the rig's model (src/lib/server/platform/model.ts). */
export interface ModelQuestion {
	messages: Array<{ role: string; content: string; images?: string[] }>;
	/** The JSON schema the answer has to fit. */
	format?: { properties: Record<string, unknown> };
	stream: boolean;
}

export interface Site {
	url: string;
	/** The public program, past the door. */
	publicUrl: string;
	/** The folder it reads. */
	published: string;
	/** Opens a page as a stranger, or signed in as Ryan. Errors on it end up in `errors`. */
	/** `kept`: in a browser of its own that keeps things, service workers too. Close `page.context()` after. */
	open(path: string, as?: { owner?: boolean; phone?: boolean; kept?: boolean }): Promise<Page>;
	/** The site's API with Ryan's key. */
	api(path: string, body?: unknown): Promise<any>;
	/** After playing the rig: for a minute it counts as there, and what comes next would wait for it. */
	rigAway(): Promise<void>;
	/** What the rig's model answers; in pieces, to hold back the rest. Null, as it starts: it's away, for a game. */
	model: null | ((asked: ModelQuestion) => string | AsyncIterable<string>);
	errors: string[];
	outside: Set<string>;
	stop(): Promise<void>;
}

/** Ollama, as far as the site knows it. An answer that's written piece by piece comes a word at a time. */
function modelServer(answer: () => Site['model']) {
	return createDoor(async (req, res) => {
		const model = answer();
		if (!model) return void res.writeHead(503).end();
		const parts: Buffer[] = [];
		for await (const p of req) parts.push(p as Buffer);
		const asked = parts.length ? JSON.parse(Buffer.concat(parts).toString()) : {};
		if (req.url === '/api/ps') return void res.end('{"models":[]}');
		if (req.url === '/api/embed') return void res.end(JSON.stringify({ embeddings: asked.input.map(() => Array(512).fill(1)) }));
		const content = model(asked);
		if (!asked.stream) return void res.end(JSON.stringify({ message: { content } }));
		for await (const word of typeof content === 'string' ? content.split(/(?<= )/) : content) res.write(`${JSON.stringify({ message: { content: word } })}\n`);
		res.end('{"done":true}\n');
	});
}

export async function startSite(): Promise<Site> {
	if (!existsSync('build/server.mjs')) throw new Error('Build it first: npm run build');
	// In memory where there is such a place: Cosmo takes no files on a disk that's nearly full.
	const dir = mkdtempSync(join(existsSync('/dev/shm') ? '/dev/shm' : tmpdir(), 'walk-'));
	for (const [path, text] of Object.entries(FILES)) {
		mkdirSync(dirname(join(dir, path)), { recursive: true });
		writeFileSync(join(dir, path), text);
	}
	const [port, mine, theirs, ollama] = [await freePort(), await freePort(), await freePort(), await freePort()];
	const url = `http://127.0.0.1:${port}`;
	const base = { ...process.env, NODE_ENV: 'production', ORIGIN: url, RIG_ALERTS: '', MAGIC_URL: '', RIG_RUNNER_SECRET: 'walk', OLLAMA_URL: `http://127.0.0.1:${ollama}` };
	let model: Site['model'] = null;
	const rigModel = modelServer(() => model);
	await new Promise<void>((r) => rigModel.listen(ollama, '127.0.0.1', r));
	const published = join(dir, 'public');
	let log = '';
	const start = (env: Record<string, string>) => {
		const p = spawn('node', ['build/server.mjs'], { env: { ...base, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
		for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (log += d));
		return p;
	};
	const until = async (what: string, ready: () => Promise<boolean> | boolean) => {
		for (let i = 0; i < 150; i++) {
			if (servers.some((s) => s.exitCode !== null)) break;
			if (await ready()) return;
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error(`${what} didn't start:\n${log}`);
	};
	const answers = (at: number) => () => fetch(`http://127.0.0.1:${at}/`).then((r) => r.ok, () => false);

	const servers = [start({ PORT: String(mine), PECKHAMR_DATA: join(dir, 'data'), COSMO_ROOT: join(dir, 'cosmo'), VAULT_ROOT: join(dir, 'vault'), PUBLISH_TO: published, RIG_MAP_FILE: join(dir, 'rig-map.json') })];
	const isPrivate = (req: IncomingMessage) =>
		/^\/(cosmo|status|api|magic|studio\/api|blog\/write)([/?]|$)/.test(req.url!) || /(^|;\s*)(peckhamr|magic)_session=/.test(req.headers.cookie ?? '') || ['authorization', 'x-auth-key', 'x-notes-sync-key'].some((h) => h in req.headers);
	const door = createDoor((req, res) => {
		const to = request({ host: '127.0.0.1', port: isPrivate(req) ? mine : theirs, path: req.url, method: req.method, headers: req.headers }, (from) => (res.writeHead(from.statusCode!, from.rawHeaders), from.pipe(res)));
		to.on('error', () => res.destroy());
		req.pipe(to);
	});
	const stopServers = async () => {
		for (const s of [door, rigModel]) (s.closeAllConnections(), s.close());
		await Promise.all(servers.map((s) => (s.kill(), s.exitCode === null && new Promise((r) => s.once('exit', r)))));
		rmSync(dir, { recursive: true, force: true });
	};
	let browser: Browser;
	try {
		await until('The private site', answers(mine));
		await until('What’s public', () => existsSync(join(published, 'vault/classes/stats/out.md')));
		servers.push(start({ PORT: String(theirs), SITE_ROLE: 'public', PECKHAMR_DATA: join(dir, 'data-public'), COSMO_ROOT: join(published, 'cosmo'), VAULT_ROOT: join(published, 'vault') }));
		await until('The public site', answers(theirs));
		await new Promise<void>((r) => door.listen(port, '127.0.0.1', r));
		browser = await chromium.launch({ executablePath: browserPath(), args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }) // it hears beeps;
	} catch (err) {
		await stopServers();
		throw err;
	}
	const db = openSqlite(join(dir, 'data/db/site.sqlite'));
	const key = await addOwnerToken(db, `pk_walk_${Date.now()}`);
	// As if the rig had listened to it: a line every three seconds.
	const cues = JSON.stringify(Array.from({ length: 40 }, (_, i) => [i * 3, `Line ${i + 1} of the talk`]));
	const talk = await db.prepare("SELECT id, owner_id FROM drive_files WHERE name = 'talk.wav'").first<{ id: string; owner_id: string }>();
	await keepFileText(db, { id: talk!.id, ownerId: talk!.owner_id, source: 'transcript', text: 'Line 1 of the talk', cues }, Date.now()).run();
	// And what the model found in a lecture, and in the syllabus.
	const idOf = async (name: string) => (await db.prepare('SELECT id FROM drive_files WHERE name = ?').bind(name).first<{ id: string }>())!.id;
	const [lecture, syllabus] = [await idOf('2099-10-01 lecture.wav'), await idOf('syllabus.txt')];
	await keepFileText(db, { id: lecture, ownerId: talk!.owner_id, source: 'transcript', text: 'Bring one note card', cues: '[[0,"Good morning"],[30,"Bring one note card"]]' }, 1).run();
	db.close();
	const index = openSqlite(join(dir, 'data/db/index.sqlite'));
	await index.prepare("INSERT INTO exam_mentions (file_id, stamp, mentions, read_at) VALUES (?, '1:1', ?, 1)").bind(lecture, JSON.stringify([{ at: 30, text: 'You can bring one note card.', about: 'bring', exam: '' }, { at: 10, text: 'Nobody said this.', about: 'on', exam: '' }])).run();
	await index.prepare("INSERT OR REPLACE INTO indexed_files (file_id, stamp, passages, error, indexed_at) VALUES (?, 'v', 1, '', 1)").bind(syllabus).run();
	await index.prepare("INSERT OR REPLACE INTO course_dates (file_id, stamp, course, dates, read_at) VALUES (?, 'v', 'stats', ?, 1)").bind(syllabus, JSON.stringify([{ day: '2099-10-15', time: '', title: 'Midterm', kind: 'exam' }])).run();
	index.close();

	const errors: string[] = [];
	const outside = new Set<string>();
	const contexts = new Map<string, Promise<BrowserContext>>();
	const context = (owner: boolean, phone: boolean, kept: boolean) => {
		const name = `${owner} ${phone} ${kept && contexts.size}`;
		if (!contexts.has(name))
			contexts.set(
				name,
				(async () => {
					const c = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1200, height: 800 }, serviceWorkers: kept ? 'allow' : 'block', permissions: kept ? ['microphone', 'clipboard-read', 'clipboard-write'] : [], acceptDownloads: true });
					await c.route(
						(to) => to.origin !== url && to.protocol.startsWith('http'),
						(r) => (outside.add(new URL(r.request().url()).host), r.abort())
					);
					if (owner) {
						const res = await c.request.post(`${url}/api/auth`, { data: { action: 'unlock_key', key }, headers: { origin: url } });
						if (!res.ok()) throw new Error(`Signing in: ${res.status()}`);
					}
					return c;
				})()
			);
		return contexts.get(name)!;
	};
	return {
		url,
		get model() { return model; },
		set model(m) { model = m; },
		publicUrl: `http://127.0.0.1:${theirs}`,
		published,
		errors,
		outside,
		async open(path, { owner = false, phone = false, kept = false } = {}) {
			const page = await (await context(owner, phone, kept)).newPage();
			page.on('pageerror', (e) => errors.push(`${path}: ${e.message}`));
			// What the content policy stopped (vite.config.ts).
			page.on('console', (m) => /Content Security Policy/i.test(m.text()) && errors.push(`${path}: ${m.text().slice(0, 300)}`));
			// Until the page has woken up: a file chosen before that would be missed.
			await page.goto(url + path, { waitUntil: 'networkidle' });
			return page;
		},
		async api(path, body) {
			const res = await fetch(url + path, { method: body ? 'POST' : 'GET', headers: { 'X-Auth-Key': key, 'Content-Type': 'application/json', Origin: url }, body: body ? JSON.stringify(body) : undefined });
			return res.json();
		},
		async rigAway() {
			const db = openSqlite(join(dir, 'data/db/site.sqlite'));
			await db.prepare("UPDATE device_state SET updated_at = 0 WHERE key LIKE '%seen%'").run();
			db.close();
		},
		async stop() {
			await browser.close();
			await stopServers();
		}
	};
}
