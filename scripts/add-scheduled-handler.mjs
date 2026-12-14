// Runs after `vite build`. adapter-cloudflare writes a Worker that only handles `fetch`;
// this moves it aside and writes a small entry that adds the cron `scheduled` handler
// (nightly backups and cleanup, src/lib/server/maintenance.ts). Wrangler bundles the TS import.
import fs from 'node:fs';
import path from 'node:path';

const dir = '.svelte-kit/cloudflare';
const entry = path.join(dir, '_worker.js');
const app = path.join(dir, '_sveltekit_worker.js');

const current = fs.readFileSync(entry, 'utf8');
if (current.includes('runMaintenance')) {
	console.log('scheduled handler already added');
	process.exit(0);
}
fs.renameSync(entry, app);
fs.writeFileSync(
	entry,
	`import app from './_sveltekit_worker.js';
import { runMaintenance } from '../../src/lib/server/maintenance.ts';

export default {
	...app,
	async scheduled(controller, env, ctx) {
		ctx.waitUntil(runMaintenance(env, controller.scheduledTime));
	}
};
`
);
// The build directory doubles as the static assets directory: keep the moved worker private.
fs.appendFileSync(path.join(dir, '.assetsignore'), '\n_sveltekit_worker.js\n');
console.log('added scheduled handler to', entry);
