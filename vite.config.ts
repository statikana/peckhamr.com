import cloudflareAdapter from '@sveltejs/adapter-cloudflare';
import nodeAdapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const nodeTarget = process.env.PECKHAMR_TARGET === 'node';

// Content hash of the resume PDF, used as a ?v= cache buster on /resume so a
// redeployed PDF is never served from a stale browser or edge cache.
function resumePdfVersion(): string {
	try {
		const pdf = readFileSync('static/ryan_peckham_resume.pdf');
		return createHash('sha256').update(pdf).digest('hex').slice(0, 12);
	} catch {
		return 'dev';
	}
}

export default defineConfig({
	define: {
		__RESUME_PDF_VERSION__: JSON.stringify(resumePdfVersion())
	},
	server: {
		allowedHosts: ['.localhost']
	},
	// Off Cloudflare, `cloudflare:workers` (tried by cf.ts and the course loader) is an empty stub.
	resolve: nodeTarget
		? {
				alias: {
					'cloudflare:workers': fileURLToPath(
						new URL('./src/lib/cloudflareWorkersStub.ts', import.meta.url)
					)
				}
			}
		: undefined,
	plugins: [
		sveltekit({
			// PECKHAMR_TARGET=node (npm run build:node): self-hosted build, see server/site/main.ts
			adapter: nodeTarget ? nodeAdapter({ out: 'build' }) : cloudflareAdapter()
		})
	]
});
