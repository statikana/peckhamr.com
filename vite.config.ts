import nodeAdapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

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
	// Self-hosted under Node: build/ is the app, build/server.mjs (server/site/main.ts) runs it.
	plugins: [sveltekit({ adapter: nodeAdapter({ out: 'build' }) })]
});
