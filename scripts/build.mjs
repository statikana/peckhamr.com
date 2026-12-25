// The production build: the SvelteKit app with adapter-node in build/, plus build/server.mjs
// (server/site/main.ts), the entry that opens the databases and serves it, and build/rig-files.mjs
// (server/files/main.ts), the separate process behind /cosmo/rig.
// Run: npm run build, then node build/server.mjs
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
execFileSync('npx', ['vite', 'build'], { cwd: rootDir, stdio: 'inherit' });
const shared = {
	bundle: true,
	platform: 'node',
	format: 'esm',
	target: 'node24',
	sourcemap: true,
	logLevel: 'info',
	tsconfigRaw: { compilerOptions: { target: 'ES2024', strict: true } }
};
await esbuild.build({
	...shared,
	entryPoints: [resolve(rootDir, 'server/site/main.ts')],
	outfile: resolve(rootDir, 'build/server.mjs'),
	// pdf.js finds its worker next to itself, so it stays in node_modules (which the rig's package has).
	external: ['./handler.js', 'pdfjs-dist']
});
await esbuild.build({
	...shared,
	entryPoints: [resolve(rootDir, 'server/files/main.ts')],
	outfile: resolve(rootDir, 'build/rig-files.mjs')
});
