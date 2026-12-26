/**
 * The built site (`npm run build` first) on a throwaway folder of made-up data, and a browser to walk
 * through it. Nothing leaves this machine: every request to another address is stopped and written
 * down in `outside`, so a page that needs one shows up.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { addOwnerToken } from '../../src/lib/server/auth/testToken.ts';
import { openSqlite } from '../../src/lib/server/platform/sqlite.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const FILES: Record<string, string | Buffer> = {
	'cosmo/Blog/First flight.md': '---\ntitle: It flew\npublished: 2026-01-02\nabout: [m-ast]\n---\nUp it went. ![](drone.png)',
	'cosmo/Blog/Idea.md': '---\ntitle: Half an idea\n---\nNot for anyone yet. ![](secret.png)',
	'cosmo/Blog/drone.png': PNG,
	'cosmo/Blog/secret.png': PNG,
	'cosmo/Class/plan.md': '# The plan\n\n- [ ] Water the *plants*\n\nWave speed is $c = 3$.\n',
	'cosmo/Class/table.csv': 'a,b\n1,2\n',
	'vault/classes/stats/mine.md': '# My own note\n\nBayes is mine.',
	'vault/classes/stats/out.md': '---\npublished: 2026-01-02\n---\n# A public note\n\nBayes for all. ![[seen.png]]',
	'vault/classes/stats/seen.png': PNG
};

const freePort = () =>
	new Promise<number>((done) => {
		const s = createServer().listen(0, '127.0.0.1', () => {
			const { port } = s.address() as { port: number };
			s.close(() => done(port));
		});
	});
const browserPath = () => process.env.CHROMIUM ?? ['/run/current-system/sw/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);

export interface Site {
	url: string;
	/** Opens a page as a stranger, or signed in as Ryan. Errors on it end up in `errors`. */
	open(path: string, as?: { owner?: boolean; phone?: boolean }): Promise<Page>;
	/** The site's API with Ryan's key. */
	api(path: string, body?: unknown): Promise<any>;
	errors: string[];
	outside: Set<string>;
	stop(): Promise<void>;
}

export async function startSite(): Promise<Site> {
	if (!existsSync('build/server.mjs')) throw new Error('Build it first: npm run build');
	// In memory where there is such a place: Cosmo takes no files on a disk that's nearly full.
	const dir = mkdtempSync(join(existsSync('/dev/shm') ? '/dev/shm' : tmpdir(), 'walk-'));
	for (const [path, text] of Object.entries(FILES)) {
		mkdirSync(dirname(join(dir, path)), { recursive: true });
		writeFileSync(join(dir, path), text);
	}
	const port = await freePort();
	const url = `http://127.0.0.1:${port}`;
	const env = { ...process.env, NODE_ENV: 'production', PORT: String(port), PECKHAMR_DATA: join(dir, 'data'), COSMO_ROOT: join(dir, 'cosmo'), VAULT_ROOT: join(dir, 'vault'), ORIGIN: url, RIG_ALERTS: '', MAGIC_URL: '', RIG_RUNNER_SECRET: '' };
	const server = spawn('node', ['build/server.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
	let log = '';
	for (const s of [server.stdout, server.stderr]) s.on('data', (d) => (log += d));
	const up = async () => {
		for (let i = 0; i < 100; i++) {
			if (server.exitCode !== null) break;
			if (await fetch(url).then((r) => r.ok, () => false)) return;
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error(`The site didn't start:\n${log}`);
	};
	let browser: Browser;
	try {
		await up();
		browser = await chromium.launch({ executablePath: browserPath() });
	} catch (err) {
		server.kill();
		rmSync(dir, { recursive: true, force: true });
		throw err;
	}
	const db = openSqlite(join(dir, 'data/db/site.sqlite'));
	const key = await addOwnerToken(db, `pk_walk_${Date.now()}`);
	db.close();

	const errors: string[] = [];
	const outside = new Set<string>();
	const contexts = new Map<string, Promise<BrowserContext>>();
	const context = (owner: boolean, phone: boolean) => {
		const name = `${owner} ${phone}`;
		if (!contexts.has(name))
			contexts.set(
				name,
				(async () => {
					const c = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1200, height: 800 }, serviceWorkers: 'block', acceptDownloads: true });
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
		errors,
		outside,
		async open(path, { owner = false, phone = false } = {}) {
			const page = await (await context(owner, phone)).newPage();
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
		async stop() {
			await browser.close();
			server.kill();
			await new Promise((r) => (server.exitCode === null ? server.once('exit', r) : r(0)));
			rmSync(dir, { recursive: true, force: true });
		}
	};
}
