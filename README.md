# peckhamr.com

Personal portfolio site and multi-app platform built with [SvelteKit](https://kit.svelte.dev/) (`@sveltejs/adapter-cloudflare`) and deployed on Cloudflare Workers + D1 (`cosmo_users`).

## Tech Stack

- **SvelteKit 3 + Svelte 5:** File-based routing, `$state` / `$derived` runes, and path-based app helpers via [`src/lib/apps.ts`](src/lib/apps.ts).
- **Cloudflare Workers & D1:** Deployed via [`wrangler.toml`](wrangler.toml) on `peckhamr.com` with path-based app routes, plus SQLite D1 (`cosmo_users`).
- **Vite 8 & TypeScript 6:** Dev server, production bundler, and `svelte-check` type verification.
- **Node 24 (`server/magic-backend`):** Optional self-hosted homelab backend (`MAGIC_MODE = "homelab"`) backed by built-in `node:sqlite` behind Cloudflare Tunnel (see [`ops/magic-backend/README.md`](ops/magic-backend/README.md)).

## Apps & Routes

Configured on `peckhamr.com` in [`wrangler.toml`](wrangler.toml) and [`src/lib/apps.ts`](src/lib/apps.ts):

| URL | Route | Description |
|---|---|---|
| `peckhamr.com` | `/` (`+page.svelte`, `/resume`) | Portfolio home, embedded interactive terminal, and resume |
| `peckhamr.com/magic` | `/magic` | Multiplayer Magic: The Gathering Commander app & TypeScript rules engine ([`src/lib/magic/docs/README.md`](src/lib/magic/docs/README.md)) |
| `peckhamr.com/cosmo` | `/cosmo` | Cosmo app backed by D1 |
| `peckhamr.com/notes` | `/notes` | Notes app & sync API |
| `peckhamr.com/media` | `/media` | Media utilities |
| `peckhamr.com/convert` | `/convert` | Conversion utilities |
| `peckhamr.com/terminal` | `/terminal` | Full-screen interactive terminal (`src/Terminal.svelte`, sanitized with DOMPurify) |
| `peckhamr.com/courses` | `/courses` | Interactive UMich multi-major & custom course plan Mermaid flowchart builder (`umflow`) |

## Development

```bash
npm install
npm run dev                 # start local Vite dev server
npm run check               # wrangler types --check + svelte-kit sync + svelte-check
npm run build               # production Cloudflare Worker + assets build
npm run preview             # local wrangler dev preview on :4173
npm run build:magic-backend # bundle Node 24 homelab backend to dist/magic-backend/main.mjs
```

### Magic Engine Tests

```bash
node --test 'src/lib/magic/**/*.test.ts'
```

## License

Private. Not publicly licensed.
