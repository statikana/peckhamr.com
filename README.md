# peckhamr.com

Personal portfolio site and multi-app platform built with [SvelteKit](https://kit.svelte.dev/). It runs self-hosted on a home server (the "rig") under Node, with Cloudflare in front for the domain, TLS and an offline page.

## How it runs

```
visitor -> peckhamr.com            Cloudflare Worker `peckhamr-edge` (ops/edge): proxy, offline page
        -> origin.peckhamr.com     Cloudflare Tunnel `rig` (outbound from the rig, no open ports)
        -> rig, 127.0.0.1:3000     node build/server.mjs (server/site/main.ts)
```

- **App:** SvelteKit 3 + Svelte 5 (runes), built with `adapter-node` (`npm run build`). [`platform.ts`](src/lib/server/platform.ts) owns the databases, the file bucket and background tasks; code reaches them through the accessors in [`cf.ts`](src/lib/server/cf.ts) (`getAuthDb`, `getDriveBucket`, `getEnvVar`...).
- **Databases:** four SQLite files (`auth`, `drive`, `notes`, `magic`) through [`sqliteD1.ts`](src/lib/server/sqliteD1.ts), a small async API over `node:sqlite` (it keeps Cloudflare D1's shape, which the code was first written against). Migrations apply when the server starts.
- **Files:** Cosmo drive, note images, uploads and Studio jobs live in a folder through [`fsBucket.ts`](src/lib/server/node/fsBucket.ts) (an R2-shaped API over files plus a SQLite index).
- **Server:** NixOS on the rig builds and runs it (`~/nixos/modules/rig/website.nix`), with data in `/var/lib/peckhamr` and secrets in sops (`~/nixos/secrets/rig.yaml`, `peckhamr-env`).
- **Access:** the server only answers Cloudflare traffic that carries the edge Worker's `X-Origin-Auth` secret. Anything else is redirected to peckhamr.com. When the rig is off, the edge Worker serves a "Back soon" page (JSON for API calls).
- **No Cloudflare build:** the site ran as a Cloudflare Worker (D1, R2) until 2026-12-23. That build was removed the same day; git history has it.

## Apps & Routes

Path-based apps, registered in [`src/lib/apps.ts`](src/lib/apps.ts):

| URL | Route | Description |
|---|---|---|
| `peckhamr.com` | `/` (`+page.svelte`, `/resume`) | Portfolio home, embedded interactive terminal, and resume |
| `peckhamr.com/magic` | `/magic` | Multiplayer Magic: The Gathering Commander app & TypeScript rules engine ([`src/lib/magic/docs/README.md`](src/lib/magic/docs/README.md)) |
| `peckhamr.com/cosmo` | `/cosmo` | Cosmo: drive, share and upload links, device bridge |
| `peckhamr.com/notes` | `/notes` | Notes app & sync API (the Obsidian vault publishes here) |
| `peckhamr.com/studio` | `/studio` | Studio: media conversion, OCR, transcription (`/media` redirects here) |
| `peckhamr.com/tex` | `/tex` | LaTeX editor: live preview (KaTeX) and PDF builds on the rig runner (`~/statikana/rig-runner`) |
| `peckhamr.com/keys` | `/keys` | All access keys: Cosmo share/upload links and Studio / TeX API keys |
| `peckhamr.com/convert` | `/convert` | Conversion utilities |
| `peckhamr.com/terminal` | `/terminal` | Full-screen interactive terminal (`src/Terminal.svelte`, sanitized with DOMPurify) |
| `peckhamr.com/courses` | `/courses` | UMich course planner: catalog, prerequisites, plan checks; public JSON API under `/courses/api` |

## Development

```bash
npm install
npm run dev                 # local Vite dev server, data in ./.data (PECKHAMR_DATA to change)
npm run check               # svelte-check
npm run test:core           # core unit tests (node --test)
npm run build               # the production build: build/ + build/server.mjs
npm run preview             # build, then run it on ./.data (port 3000)
```

## Deploy

```bash
git push && npm run deploy  # deploys the pushed master to the rig (scripts/deploy-rig.sh)
```

`npm run deploy` waits for GitHub Actions to pass on the pushed commit (`DEPLOY_SKIP_CI=1` to skip), pins it in `~/nixos` (`nix flake update peckhamr --refresh`) and runs `reb-rig`, which builds the site on the rig and restarts it. The edge Worker changes rarely: `cd ops/edge && npx wrangler deploy`.

### Database Migrations

Each database has its schema in `migrations/<domain>/NNNN_name.sql` (`auth`, `drive`, `notes`, `magic`). The server applies pending ones at start (`applyMigrations()`, tracked in `_peckhamr_migrations`). They're read from disk ([`migrations.ts`](src/lib/server/migrations.ts)); the rig's Nix build ships `migrations/` next to `build/`. To change a schema, add a new numbered file (never edit an applied one).

### Nightly Maintenance & Backups

The server runs [`src/lib/server/maintenance.ts`](src/lib/server/maintenance.ts) every day at 09:17 UTC. Each night it:

- writes a gzipped SQL dump of each database to the file bucket at `_backups/d1/<YYYY-MM-DD>/<db>.sql.gz` (30 days kept)
- permanently deletes Drive items that have been in the trash for 30 days
- releases abandoned upload-link uploads and removes expired sessions, pairing codes and metrics grants

The result of the last run is at `_backups/last-run.json`. The laptop copies all of `/var/lib/peckhamr` to `~/backups/peckhamr` daily (`~/nixos/home/laptop/peckhamr-backup.nix`). To restore a database from a dump, on the rig or from the laptop's copy:

```bash
node scripts/fs-bucket-get.mjs ~/backups/peckhamr/files                 # list the backups
node scripts/fs-bucket-get.mjs ~/backups/peckhamr/files _backups/d1/<date>/peckhamr_drive.sql.gz drive.sql.gz
gunzip drive.sql.gz && sqlite3 drive.sqlite < drive.sql
# then on the rig: systemctl stop peckhamr, replace /var/lib/peckhamr/db/drive.sqlite
# (owner peckhamr), systemctl start peckhamr
```

### Magic Engine Tests

```bash
node --test 'src/lib/magic/**/*.test.ts'
```

## License

Private. Not publicly licensed.
