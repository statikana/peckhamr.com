// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	/** Content hash of static/ryan_peckham_resume.pdf, injected by vite.config.ts. */
	const __RESUME_PDF_VERSION__: string;

	namespace App {
		/**
		 * adapter-node passes { req }. `cf` is Cloudflare's geo data from the edge Worker
		 * (hooks.server.ts). Databases, files and settings come from lib/server/platform/services.ts.
		 */
		interface Platform {
			req?: import('node:http').IncomingMessage;
			cf?: IncomingRequestCfProperties;
		}

		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
	}
}

export {};
