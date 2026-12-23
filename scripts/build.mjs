// The production build: the SvelteKit app with adapter-node in build/, plus build/server.mjs
// (server/site/main.ts), the entry that opens the databases and serves it.
// Run: npm run build, then node build/server.mjs
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
execFileSync('npx', ['vite', 'build'], { cwd: rootDir, stdio: 'inherit' });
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
	tsconfigRaw: { compilerOptions: { target: 'ES2024', strict: true } }
});
