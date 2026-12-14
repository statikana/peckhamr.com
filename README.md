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
| `peckhamr.com/studio` | `/studio` | Studio: media conversion, OCR, transcription (`/media` redirects here) |
| `peckhamr.com/tex` | `/tex` | LaTeX editor: live preview (KaTeX) and PDF builds on the rig runner (`~/statikana/rig-runner`) |
| `peckhamr.com/keys` | `/keys` | All access keys: Cosmo share/upload links and Studio / TeX API keys |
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
npm run deploy              # build, apply D1 migrations (remote), then wrangler deploy
```

### Database Migrations

Each D1 database has its schema in `migrations/<domain>/NNNN_name.sql` (`auth`, `drive`, `notes`, `magic`), wired up via `migrations_dir` in `wrangler.toml`. The Worker does **not** create tables at runtime.

```bash
npm run db:migrate:local    # apply to local dev D1 (run after cloning or pulling new migrations)
npm run db:migrate:remote   # apply to production D1 (also run by `npm run deploy`)
npm run db:gen              # after adding/editing a migration: re-embed into src/lib/server/migrations.generated.ts
```

To change a schema, add a new numbered file (never edit an applied one), then run `npm run db:gen`. Tests and the homelab Magic backend apply the same files through `createSqliteD1(path, { migrate: [...] })` / `applyMigrations()`; `npm run check` fails if the generated module is stale.

### Nightly Maintenance & Backups

A cron trigger (`[triggers]` in `wrangler.toml`, 09:17 UTC) runs [`src/lib/server/maintenance.ts`](src/lib/server/maintenance.ts); `scripts/add-scheduled-handler.mjs` adds the `scheduled` handler to the adapter's Worker at build time. Each night it:

- writes a gzipped SQL dump of each D1 database to R2 at `cosmo-drive/_backups/d1/<YYYY-MM-DD>/<db>.sql.gz` (30 days kept)
- permanently deletes Drive items that have been in the trash for 30 days
- releases abandoned upload-link uploads and removes expired sessions, pairing codes and metrics grants

The result of the last run is in `cosmo-drive/_backups/last-run.json`. To restore:

```bash
wrangler r2 object get cosmo-drive/_backups/d1/<date>/peckhamr_drive.sql.gz --remote --file drive.sql.gz
gunzip drive.sql.gz
sqlite3 restored.db < drive.sql                                # or, into an empty D1 database:
wrangler d1 execute <empty-db> --remote --file drive.sql
```

Run it locally with `npm run build && wrangler dev --test-scheduled`, then open `/__scheduled`.

### Magic Engine Tests

```bash
node --test 'src/lib/magic/**/*.test.ts'
```

## License

Private. Not publicly licensed.
