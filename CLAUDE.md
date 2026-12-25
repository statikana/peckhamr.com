# peckhamr.com

SvelteKit site and apps, self-hosted on the rig under Node. Production (deploys, backups, edge Worker, secrets) is in `docs/operations.md`. Apps, commands and the code map:

@README.md

## "commit" means commit + push + live
Every push to `master` goes live by itself once CI passes, so unfinished work belongs on a branch. Commit, `git push`, then `npm run deploy` to watch it go live, without stopping to ask in between. Exception: stop and flag it first if the change adds a migration that drops or rewrites data, or touches what `server/files/main.ts` is built from. The rig holds such versions; only use `DEPLOY_APPROVE=1` after Ryan said yes to that change.

## Before every commit
- `npm run verify` (types and tests). A hook runs it again before `master` is pushed
- `npm run build` if you touched dependencies, `server/site/` or anything loaded at startup

## Rules
- Anything in `+page.svelte` / `+page.ts` runs on the client. Secrets and database access belong in `+page.server.ts`, `+server.ts` or `src/lib/server/`.
- Reach databases, files, Cosmo's folder and settings through `services()` and `env()` in `src/lib/server/platform/services.ts`. Tests put their own in place with `replaceServices`.
- `Database` / `FileStore` (`src/server-types.d.ts`) are what `sqlite` and `fileStore` implement, nothing more.
- A new action in Cosmo goes in the file for its topic in `src/lib/server/cosmo/api/`, listed in the route.
- Server code lives in `src/lib/server/<area>/`: `platform`, `auth`, `cosmo`, `notes`, `blog`, `runner`, `studio`, `status`, `rig`. A new file goes in the area it serves, not loose in `server/`.
- Migrations: add a new numbered file, never edit an applied one.
- `site.sqlite` holds everything real and is backed up; `index.sqlite` holds only what can be rebuilt (it's not backed up). Anything a person made or decided goes in `site`.
- Script-facing endpoints: SvelteKit refuses POST/PUT with a form content type, or none, unless `Origin` matches. Take raw bodies with a real `Content-Type`, and test against `npm run preview` (dev doesn't check).
- Files in Cosmo can come from anyone with an upload link: sanitize whatever you render from them, and serve them so they can't run as pages (`streamFile.ts`).
- Cosmo's folder is the truth and the `drive_*` tables in `site.sqlite` are its index. Anything that renames, moves, trashes or deletes drive rows goes through `tree.change()`; after adding a file, call `tree.sync()`. Never write into `/srv/cosmo` directly.
- The rig's disks are read only through `rig-files`. Never give the site itself access to them, and gate every route that uses it with `requireRigAccess`.
- Whatever is in Cosmo's `Blog` folder with a `published` day is public, pictures it shows included. Never put or publish anything there that Ryan didn't ask for.
- Secrets never go in files. This repo is public.
- OAuth callbacks are `https://peckhamr.com/api/auth/callback/{google,github}`.
- GPU work runs on the rig, never on the laptop.
- Magic's game, table and rules live in `~/statikana/magic-web` and `~/statikana/mtg-engine`. Here it's only the proxy (`server/site/magic.ts`) and sign-in (`src/routes/magic/api/auth`, `players.ts`). The old TypeScript engine is at the tag `ts-magic-final`.

## Style
- Check layouts at phone width; cosmo and notes get used from a phone.
- Site copy: no em dashes, and no sales pitch: say what a thing is.
- Commit messages: `feat(cosmo): ...`, `fix(auth): ...`.

## Docs
Each fact has one home. Update it in the same commit as the code:

| Changed | Update |
|---|---|
| An app, a command, where code lives | `README.md` |
| Deploys, jobs, data, backups, edge, secrets | `docs/operations.md` |
| A rule for agents | this file |
| Homelab plans and to-dos | Cosmo `Homelab/` (`cosmo` skill) |
