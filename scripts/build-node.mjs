// Self-hosted build (server/site/main.ts): the SvelteKit app with adapter-node in build/,
// plus build/server.mjs, the entry that gives it the Worker's bindings. Run: node build/server.mjs
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
execFileSync('npx', ['vite', 'build'], {
	cwd: rootDir,
	stdio: 'inherit',
	env: { ...process.env, PECKHAMR_TARGET: 'node' }
});
await esbuild.build({
	entryPoints: [resolve(rootDir, 'server/site/main.ts')],
	outfile: resolve(rootDir, 'build/server.mjs'),
	bundle: true,
	platform: 'node',
	format: 'esm',
	target: 'node24',
	sourcemap: true,
	logLevel: 'info',
	external: ['./handler.js'],
	tsconfigRaw: { compilerOptions: { target: 'ES2024', strict: true } },
	alias: {
		'cloudflare:workers': resolve(rootDir, 'src/lib/cloudflareWorkersStub.ts')
	}
});
