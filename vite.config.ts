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

/**
 * What a page may load and run: only what comes with the site. Anything that gets a script onto a page
 * (a file someone sent, a library gone bad) still can't run it. Inline styles are allowed: Svelte,
 * KaTeX and the TeX preview write them. Pictures may come from anywhere over https, because Markdown
 * files show them. Whisper's model comes from Hugging Face, and is data.
 */
const csp = {
	mode: 'auto' as const,
	directives: {
		'default-src': ['self'],
		'script-src': ['self', 'wasm-unsafe-eval'],
		'worker-src': ['self', 'blob:'],
		'style-src': ['self', 'unsafe-inline'],
		'img-src': ['self', 'data:', 'blob:', 'https:'],
		'media-src': ['self', 'blob:'],
		'font-src': ['self', 'data:'],
		'connect-src': ['self', 'blob:', 'data:', 'https://huggingface.co', 'https://*.huggingface.co', 'https://*.hf.co'],
		'frame-src': ['self', 'blob:'],
		'object-src': ['none'],
		'base-uri': ['self'],
		'form-action': ['self'],
		'frame-ancestors': ['self']
	} as const
};

export default defineConfig({
	define: {
		__RESUME_PDF_VERSION__: JSON.stringify(resumePdfVersion())
	},
	server: {
		allowedHosts: ['.localhost']
	},
	// So a worker loads what's rarely needed when it needs it. The other format puts everything in one file.
	worker: { format: 'es' },
	// Self-hosted under Node: build/ is the app, build/server.mjs (server/site/main.ts) runs it.
	plugins: [sveltekit({ adapter: nodeAdapter({ out: 'build' }), csp: csp as never })]
});
