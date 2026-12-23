# peckhamr.com

Personal site and multi-app platform: SvelteKit 3 + Svelte 5 (runes). It runs self-hosted on the rig under Node (`npm run build`, `server/site/main.ts`; NixOS config `~/nixos/modules/rig/website.nix`). `src/lib/server/platform.ts` owns the four SQLite databases (`sqliteD1`), the file bucket (`src/lib/server/node/fsBucket.ts`) and background tasks. Cloudflare only fronts it: the `peckhamr-edge` Worker (`ops/edge`) proxies peckhamr.com through a Cloudflare Tunnel and shows an offline page when the rig is down. There is no Cloudflare build of the site anymore (removed 2026-12-23). See README.md for the app/route table.

## Commands
- `npm run dev`: local dev server (data in `./.data`; set `PECKHAMR_DATA` to point elsewhere)
- `npm run check`: svelte-check. Run before every commit.
- `npm run test:core`: core unit tests (`node --test`, TS run directly by Node 24)
- `node --test 'src/lib/magic/**/*.test.ts'`: Magic engine tests (separate CI job)
- `node --test src/lib/magic/architecture.test.ts`: Magic architecture ratchet (CI runs it)
- `npm run courses:validate`: validates `static/courses-data/` (CI runs it)
- `npm run deploy`: deploy the pushed `master` to the rig (`scripts/deploy-rig.sh`: waits for that commit's CI to pass, pins it in `~/nixos`, then `reb-rig`). Migrations run when the site starts. `DEPLOY_SKIP_CI=1` skips the CI wait; `DEPLOY_CHECK_ONLY=1` only checks CI.
- `npm run build`: the production build (`node build/server.mjs` runs it); `npm run preview` builds and runs it on `./.data`

## "commit" means commit + push + deploy
When I say commit: commit, `git push`, then `npm run deploy`, without stopping to ask in between. Exception: stop and flag it first if the change adds a migration that drops or rewrites data.

## Layout
- `src/routes/`: one folder per app (`cosmo`, `magic`, `notes`, `studio` (was `media`; `/media` redirects), `tex`, `courses`, `convert`, `terminal`, `resume`) plus `keys` (all access keys) and `api/`
- Rig runner: `~/statikana/rig-runner` (Rust, its own repo) runs signed jobs from the Studio queue (`op=tex` today) in a sandbox. It runs on the rig as a system service talking to the site on localhost (`~/nixos/modules/rig/runner.nix`; logs: `journalctl -u rig-runner`). Needs the same secret on both sides: `RIG_RUNNER_SECRET` for the site (sops `peckhamr-env`), `RUNNER_SECRET`/`RUNNER_SECRET_FILE` for the runner (sops `rig-runner-secret`).
- `src/lib/<app>/`: app logic. `src/lib/apps.ts` is the app registry (path-based apps).
- `src/lib/server/`: server-only code: custom Google/GitHub OAuth (`oauth.ts`; sessions live in `src/lib/magic/db.ts`), `platform.ts` (databases, file bucket, background tasks), `cf.ts` (the accessors: `getAuthDb`, `getDriveBucket`, `getEnvVar`...), `sqliteD1.ts` (async API over `node:sqlite`, D1-shaped), `migrations.ts`
- `migrations/<domain>/*.sql`: migrations for the four DBs (`auth`, `drive`, `notes`, `magic`), read from disk and applied at startup
- `server/site/`: the Node entry for the self-hosted site. `ops/edge/`: the Worker on peckhamr.com (proxy + offline page, runbook in its README)
- `src/lib/magic/docs/`: Magic engine architecture and invariants. Read before touching the engine.

## Gotchas
- Migrations: add a new numbered file, never edit an applied one. They apply when the server starts (tests apply them to in-memory databases).
- Anything in `+page.svelte` / `+page.ts` runs on the client. Secrets and DB access belong in `+page.server.ts`, `+server.ts` or `src/lib/server/`.
- Secrets: never write them to files. The rig's live ones are in sops (`~/nixos/secrets/rig.yaml`, `peckhamr-env`); the edge Worker has `ORIGIN_SECRET` via `wrangler secret put`. Local dev secrets go in `.env` (gitignored).
- OAuth callbacks are `https://peckhamr.com/api/auth/callback/{google,github}`.
- Get databases, the bucket and settings through the `cf.ts` accessors, which take `platform` so tests can inject `platform.env`. The global `D1Database` / `R2Bucket` types (`src/server-types.d.ts`) describe what `sqliteD1` and `fsBucket` implement, nothing more.
- Mobile matters: check layouts at phone width, as I use cosmo/notes from my phone.
- The Rust rewrite of Magic lives in `~/statikana/mtg-engine` and `~/statikana/magic-web`; the TS engine here is the legacy one.

## Style
- Site copy: no em dashes.
- Commit messages: conventional style, e.g. `feat(cosmo): ...`, `fix(auth): ...`.
