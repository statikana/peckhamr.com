# peckhamr.com

By hand in production (it's down, deploys, restoring, secrets): `docs/operations.md`. What runs on the rig, with ports, users and logs: `rig-map` there. Apps, commands and where things are:

@README.md

## "commit" means commit + push + live
`git pull` first: the newest work may come from the rig, or from the laptop. Every push to `master` goes live by itself once CI passes, so unfinished work belongs on a branch. When a change is done and checked, do all of it without being asked: commit, `git push`, then `npm run deploy` to watch it go live, without asking in between. The rig holds a version with a migration that drops or rewrites data, or that touches what `server/files/main.ts` is built from. Ryan doesn't need to be asked about those either (2026-12-31): rehearse it on a copy, have a way back, put it live from the laptop with `DEPLOY_APPROVE=1 npm run deploy`, and say what was removed.

## Before every commit
- `npm run verify` (types and tests). A hook runs it again before `master` is pushed
- `npm run build && npm run walk` if you changed a page, who may see something, or how it loads. A page or a way in that's new gets a line in `test/browser/walk.test.ts`
- `npm run build` if you touched dependencies, `server/site/` or anything loaded at startup

## Rules
- `+page.svelte` and `+page.ts` are sent to the browser. Secrets and database access belong in `+page.server.ts`, `+server.ts` or `src/lib/server/`.
- Reach databases, files, Cosmo's folder and settings through `services()` and `env()` in `src/lib/server/platform/services.ts`. Tests put their own in place with `replaceServices`.
- A new action in Cosmo goes in the file for its topic in `src/lib/server/cosmo/api/`, listed in the route.
- A new server file goes in the area it serves, `src/lib/server/<area>/`. Areas only use the ones before them, and only `cosmo/rows.ts` and `tree.ts` write the rows of Cosmo's files: `boundaries.test.ts` has the order and checks both.
- Migrations: add a new numbered file, never edit an applied one.
- `site.sqlite` holds everything real and is backed up; `index.sqlite` holds only what can be rebuilt, so it gets no nightly dump. Anything a person made or decided goes in `site`.
- Scripts, fonts and libraries come from npm and are served from here, never from a CDN: the content policy in `vite.config.ts` stops anything else.
- What the site does by itself starts in `server/site/main.ts` with `every(...)`, one line per task, so it shows on Status and one failing doesn't stop another.
- Script-facing endpoints: SvelteKit refuses POST/PUT with a form content type, or none, unless `Origin` matches. Take raw bodies with a real `Content-Type`, and test against `npm run preview` (dev doesn't check).
- Files in Cosmo can come from anyone with an upload link: sanitize whatever you render from them, and serve them so they can't run as pages (`streamFile.ts`).
- Cosmo's folder is the truth and the `drive_*` tables in `site.sqlite` are its index. Anything that renames, moves, trashes or deletes drive rows goes through `tree.change()`; after adding a file, call `tree.sync()`. Never write into `/srv/cosmo` directly.
- The rig's disks are read only through `rig-files`. Never give the site itself access to them, and gate every route that uses it with `requireRigAccess`.
- Whatever is in Cosmo's `Blog` folder with a `published` day is public, pictures it shows included. Never put or publish anything there that Ryan didn't ask for.
- Secrets never go in files. This repo is public.
- OAuth callbacks are `https://peckhamr.com/api/auth/callback/{google,github}`.
- GPU work runs on the rig, never on the laptop.
- On the rig a firewall lets the site connect to Magic, Ollama and the internet, and to nothing else there, at home or on the tailnet. Before the site talks to another program on the rig, that port needs a line in nixos: `rig.walls` (`modules/rig/system/home-walls.nix`).
- The Obsidian vault is the only truth for notes. The site reads it and never writes, only `vault-service` on the rig does. Don't edit Ryan's notes in bulk without asking.
- Try sign-ins on a local preview. After one on the live site, sign out: each is a way in until it ends.
- What a change to search does to the answers is measured (`scripts/search-eval.ts`), before and after. Don't clear `page_texts`: the GPU needs about four hours to read every page again.
- Magic's game, table and rules live in `~/statikana/magic-web` (server, page) and `~/statikana/magic-engine` (rules). Here it's only the proxy (`server/site/magic.ts`) and sign-in (`src/routes/magic/api/auth`, `players.ts`).

## Style
- Check layouts at phone width; cosmo and notes get used from a phone.
- Site copy: no em dashes, and no sales pitch: say what a thing is, faults included. Calm pages: no big hero, gradients or motion.
- Commit messages: `feat(cosmo): ...`, `fix(auth): ...`.

## Docs
How docs are kept is the same for all of Ryan's projects, and every session on the laptop and the rig is given it (`home/common/claude/everywhere.md` in nixos): as little prose as possible, and each fact where it can't go stale. Here:

- A script goes in `scripts/`, with `--help`, and one line in `README.md`. So does an app, or where to start reading.
- `docs/operations.md` is only for when the rig is down, and where the data and secrets are.
- `docs-check` runs before `master` is pushed.
