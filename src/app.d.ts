// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		interface Platform {
			env: Env;
			ctx: ExecutionContext;
			caches: CacheStorage;
			cf?: IncomingRequestCfProperties;
			/**
			 * Set only by the homelab magic-backend: the user the Cloudflare Worker
			 * resolved for this request (null = anonymous). When present, Magic
			 * routes trust it instead of reading sessions from AUTH_DB.
			 */
			magicProxyUser?: import('./lib/magic/types.ts').MagicUser | null;
		}

		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
	}
}

export {};
