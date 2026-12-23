# peckhamr.com

Personal site and multi-app platform: SvelteKit 3 + Svelte 5 (runes). It runs self-hosted on the rig under Node (`npm run build:node`, `server/site/main.ts`; NixOS config `~/nixos/modules/rig/website.nix`): the four databases are SQLite files (`sqliteD1`), the R2 bucket is a folder (`src/lib/server/node/fsBucket.ts`). Cloudflare only fronts it: the `peckhamr-edge` Worker (`ops/edge`) proxies peckhamr.com through a Cloudflare Tunnel and shows an offline page when the rig is down. The Cloudflare build (`adapter-cloudflare`, D1, R2) still works and is the rollback copy. See README.md for the app/route table.

## Commands
- `npm run dev`: local dev server
- `npm run check`: migration staleness check + `wrangler types --check` + svelte-check. Run before every commit.
- `npm run test:core`: core unit tests (`node --test`, TS run directly by Node 24)
- `node --test 'src/lib/magic/**/*.test.ts'`: Magic engine tests (separate CI job)
- `node --test src/lib/magic/architecture.test.ts`: Magic architecture ratchet (CI runs it)
- `npm run courses:validate`: validates `static/courses-data/` (CI runs it)
- `npm run deploy`: deploy the pushed `master` to the rig (`scripts/deploy-rig.sh`: pins it in `~/nixos`, then `reb-rig`). Migrations run when the site starts.
- `npm run build:node`: the self-hosted build (`node build/server.mjs` runs it; `PECKHAMR_DATA` holds the data)
- `npm run deploy:cloudflare`: the old Worker (rollback copy on workers.dev; it no longer has the domain)
- `npm run gen`: regenerate `worker-configuration.d.ts` after changing `wrangler.toml` (ignores `.env` and the built worker, so the output matches CI)

## "commit" means commit + push + deploy
When I say commit: commit, `git push`, then `npm run deploy`, without stopping to ask in between. Exception: stop and flag it first if the change adds a migration that drops or rewrites data.

## Layout
- `src/routes/`: one folder per app (`cosmo`, `magic`, `notes`, `studio` (was `media`; `/media` redirects), `tex`, `courses`, `convert`, `terminal`, `resume`) plus `keys` (all access keys) and `api/`
- Rig runner: `~/statikana/rig-runner` (Rust, its own repo) runs signed jobs from the Studio queue (`op=tex` today) in a sandbox. Needs the same secret on both sides: `RIG_RUNNER_SECRET` for the site (sops `peckhamr-env`), `RUNNER_SECRET`/`RUNNER_SECRET_FILE` for the runner (sops `rig-runner-secret`).
- `src/lib/<app>/`: app logic. `src/lib/apps.ts` is the app registry (path-based apps).
- `src/lib/server/`: server-only code: custom Google/GitHub OAuth (`oauth.ts`; sessions live in `src/lib/magic/db.ts`), `sqliteD1.ts` (D1-compatible SQLite wrapper used off-Cloudflare), generated migrations
- `migrations/<domain>/*.sql`: D1 migrations for the four DBs (`auth`, `drive`, `notes`, `magic`)
- `server/site/`: the Node entry for the self-hosted site. `ops/edge/`: the Worker on peckhamr.com (proxy + offline page, runbook in its README)
- `server/magic-backend/`, `ops/magic-backend`: the older split where only Magic ran at home (`MAGIC_MODE = "homelab"`); unused now that the whole site, Magic included, runs on the rig
- `src/lib/magic/docs/`: Magic engine architecture and invariants. Read before touching the engine.

## Gotchas
- After adding or editing a migration, run `npm run db:gen` (regenerates `src/lib/server/migrations.generated.ts`). `npm run check` fails if it's stale.
- Anything in `+page.svelte` / `+page.ts` runs on the client. Secrets and DB access belong in `+page.server.ts`, `+server.ts` or `src/lib/server/`.
- Secrets: never write them to files or `wrangler.toml`. The rig's live ones are in sops (`~/nixos/secrets/rig.yaml`, `peckhamr-env`); the edge Worker has `ORIGIN_SECRET` via `wrangler secret put`. Local dev secrets go in `.env` (gitignored).
- OAuth callbacks are `https://peckhamr.com/api/auth/callback/{google,github}`.
- Code must work under Node (production) and on Workers (rollback): bindings come from `platform.env` either way; use `sqliteD1`-compatible SQL and the R2 subset `fsBucket.ts` implements.
- Mobile matters: check layouts at phone width, as I use cosmo/notes from my phone.
- The Rust rewrite of Magic lives in `~/statikana/mtg-engine` and `~/statikana/magic-web`; the TS engine here is the legacy one.

## Style
- Site copy: no em dashes.
- Commit messages: conventional style, e.g. `feat(cosmo): ...`, `fix(auth): ...`.
