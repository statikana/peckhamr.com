# peckhamr.com

Personal site and multi-app platform: SvelteKit 3 + Svelte 5 (runes) on Cloudflare Workers, with D1, R2 and a Node homelab backend for Magic. See README.md for the app/route table.

## Commands
- `npm run dev`: local dev server
- `npm run check`: migration staleness check + `wrangler types --check` + svelte-check. Run before every commit.
- `npm run test:core`: core unit tests (`node --test`, TS run directly by Node 24)
- `node --test 'src/lib/magic/**/*.test.ts'`: Magic engine tests (separate CI job)
- `node --test src/lib/magic/architecture.test.ts`: Magic architecture ratchet (CI runs it)
- `npm run courses:validate`: validates `static/courses-data/` (CI runs it)
- `npm run deploy`: build, apply **remote** D1 migrations, then `wrangler deploy`
- `npm run gen`: regenerate `worker-configuration.d.ts` after changing `wrangler.toml` (ignores `.env` and the built worker, so the output matches CI)

## "commit" means commit + push + deploy
When I say commit: commit, `git push`, then `npm run deploy`, without stopping to ask in between. Exception: stop and flag it first if the change adds a D1 migration that drops or rewrites data.

## Layout
- `src/routes/`: one folder per app (`cosmo`, `magic`, `notes`, `studio` (was `media`; `/media` redirects), `tex`, `courses`, `convert`, `terminal`, `resume`) plus `keys` (all access keys) and `api/`
- Rig runner: `~/statikana/rig-runner` (Rust, its own repo) runs signed jobs from the Studio queue (`op=tex` today) in a sandbox. Needs the same secret on both sides: `RIG_RUNNER_SECRET` (or `RUNNER_SECRET`) on the Worker, `RUNNER_SECRET`/`RUNNER_SECRET_FILE` for the runner.
- `src/lib/<app>/`: app logic. `src/lib/apps.ts` is the app registry (path-based apps).
- `src/lib/server/`: server-only code: auth/OAuth (`better-auth`), `sqliteD1.ts` (D1-compatible SQLite wrapper used off-Cloudflare), generated migrations
- `migrations/<domain>/*.sql`: D1 migrations for the four DBs (`auth`, `drive`, `notes`, `magic`)
- `server/magic-backend/`, `ops/`: self-hosted Node backend for Magic (`MAGIC_MODE = "homelab"`) behind Cloudflare Tunnel
- `src/lib/magic/docs/`: Magic engine architecture and invariants. Read before touching the engine.

## Gotchas
- After adding or editing a migration, run `npm run db:gen` (regenerates `src/lib/server/migrations.generated.ts`). `npm run check` fails if it's stale.
- Anything in `+page.svelte` / `+page.ts` runs on the client. Secrets and DB access belong in `+page.server.ts`, `+server.ts` or `src/lib/server/`.
- Secrets: never write them to files or `wrangler.toml`. I set them with `wrangler secret put`. Local dev secrets go in `.env` (gitignored).
- OAuth callbacks are `https://peckhamr.com/api/auth/callback/{google,github}`.
- Prefer designs that also work self-hosted (the site may move to a home server); keep using the `sqliteD1` and `MAGIC_MODE` patterns.
- Mobile matters: check layouts at phone width, as I use cosmo/notes from my phone.
- The Rust rewrite of Magic lives in `~/statikana/mtg-engine` and `~/statikana/magic-web`; the TS engine here is the legacy one.

## Style
- Site copy: no em dashes.
- Commit messages: conventional style, e.g. `feat(cosmo): ...`, `fix(auth): ...`.
