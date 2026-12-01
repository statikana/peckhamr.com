# peckhamr.com

Personal portfolio site and multi-app platform built with [SvelteKit](https://kit.svelte.dev/) (`@sveltejs/adapter-cloudflare`) and deployed on Cloudflare Workers + D1 (`cosmo_users`).

## Tech Stack

- **SvelteKit 3 + Svelte 5:** File-based routing, `$state` / `$derived` runes, and subdomain-to-route rewriting via [`src/lib/apps.ts`](src/lib/apps.ts) and [`src/hooks.ts`](src/hooks.ts).
- **Cloudflare Workers & D1:** Deployed via [`wrangler.toml`](wrangler.toml) with Custom Domains for the apex and six app subdomains, plus SQLite D1 (`cosmo_users`).
- **Vite 8 & TypeScript 6:** Dev server, production bundler, and `svelte-check` type verification.
- **Node 24 (`server/magic-backend`):** Optional self-hosted homelab backend (`MAGIC_MODE = "homelab"`) backed by built-in `node:sqlite` behind Cloudflare Tunnel (see [`ops/magic-backend/README.md`](ops/magic-backend/README.md)).

## Apps & Subdomains

Configured in [`wrangler.toml`](wrangler.toml) and [`ops/app-subdomains/README.md`](ops/app-subdomains/README.md):

| Domain | Route | Description |
|---|---|---|
| `peckhamr.com` | `/` (`+page.svelte`, `/resume`) | Portfolio home, embedded interactive terminal, and resume |
| `magic.peckhamr.com` | `/magic` | Multiplayer Magic: The Gathering Commander app & TypeScript rules engine ([`src/lib/magic/docs/README.md`](src/lib/magic/docs/README.md)) |
| `cosmo.peckhamr.com` | `/cosmo` | Cosmo app backed by D1 |
| `notes.peckhamr.com` | `/notes` | Notes app & sync API |
| `media.peckhamr.com` | `/media` | Media utilities |
| `convert.peckhamr.com` | `/convert` | Conversion utilities |
| `terminal.peckhamr.com` | `/terminal` | Full-screen interactive terminal (`src/Terminal.svelte`, sanitized with DOMPurify) |
| `courses.peckhamr.com` | `/courses` | Interactive UMich Computer Engineering course & prerequisite Mermaid flowchart planner (`umflow`) |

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
