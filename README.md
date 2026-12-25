# peckhamr.com

Personal site and app platform: SvelteKit 3, Svelte 5 and TypeScript, self-hosted under Node 24 on a home server (the "rig"). Cloudflare only sits in front, for the domain, TLS and an offline page.

| Looking for | Go to |
|---|---|
| Deploys, backups, restores, the edge Worker, secrets, "it's down" | [docs/operations.md](docs/operations.md) |
| Rules for coding agents | [CLAUDE.md](CLAUDE.md) |
| Magic: the server and table / the rules engine | `statikana/magic-web` (private) / [statikana/magic-engine](https://github.com/statikana/magic-engine), `~/statikana/mtg-engine` here |
| The server's NixOS config | [statikana/nixos](https://github.com/statikana/nixos), `modules/rig/site/website.nix` |

## Apps

Routes are in `src/routes/<app>`, logic in `src/lib/<app>`, server code in `src/lib/server/<area>` (`platform`, `auth`, `cosmo`, `notes`, `blog`, `runner`, `studio`, `status`, `rig`).

| Path | What |
|---|---|
| `/`, `/resume` | Home: who Ryan is, with projects and experiences. Each project and experience opens a page of its own (`/work/<id>`). And the resume |
| `/blog` | Posts, kept as Markdown files in Cosmo's `Blog` folder. A post can be about projects and experiences, and then shows on their pages too. Written at `/blog/write` (or in any editor), only for the owner; a draft until it has a `published` day |
| `/cosmo` | File drive over a real folder: share and upload links, API keys for Studio and TeX, previews, search inside files, shared clipboard. Also browses the rig's own disks, read-only, for the owner over Tailscale ([access rules](docs/operations.md#rig-files)) |
| `/notes` | Class notes from the Obsidian vault on the rig, public and read-only. In Cosmo they're under Notes, with photos of pages and lecture notes, and Ask, which answers from the notes and everything in Cosmo (the rig's model) |
| `/studio` | Convert, trim, OCR and transcribe media (`/convert` and `/media` lead here) |
| `/tex` | LaTeX editor: live preview, PDF builds on the server. A `.tex` in Cosmo opens there from its menu (`?file=`), saves itself back, and gets its PDF next to it |
| `/courses` | UMich course planner, with a public JSON API under `/courses/api` |
| `/magic` | Multiplayer Commander. Its own service on the rig (magic-web, in Rust): this site only passes `/magic` on to it (`server/site/magic.ts`) and signs players in (`src/routes/magic/api/auth`) |
| `/terminal` | The terminal, full screen |
| `/status` | Owner only: the rig now and over time (power and its cost, internet speed, each service's last 30 days, backups, open problems), and the GPU's queue, where the card can be reserved. `/status/storage` shows what fills the disks, `/status/log` who did what and what broke, `/status/visitors` who visited, `/status/links` fixes links in the notes that lead nowhere |

## Develop

```bash
npm install
npm run dev         # Vite; data goes in ./.data
npm run check       # types and Svelte diagnostics
npm test            # unit tests
npm run preview     # production build, then run it on ./.data (port 3000)
```

Local secrets go in `.env` (gitignored). `PECKHAMR_DATA` points at a different data folder.

| Also | Command |
|---|---|
| Work on the rig's part of Cosmo | `RIG_FILES_SOCKET=.data/rig.sock node server/files/main.ts`, and `RIG_FILES_SOCKET=.data/rig.sock RIG_ACCESS_LOCAL=1 npm run dev` |
| Look at the live databases (read-only, on the rig) | `scripts/rig-sql.sh site "SELECT ..."` (or `index`) |
| Validate / refresh the course catalog | `npm run courses:validate` / `npm run courses:sync` |
| Ship it | `git push` to `master` ([details](docs/operations.md#deploy)) |

## How it fits together

```
visitor -> peckhamr.com          Cloudflare Worker "peckhamr-edge" (ops/edge)
        -> origin.peckhamr.com   Cloudflare Tunnel, outbound only: no open ports
        -> rig 127.0.0.1:3000    node build/server.mjs (server/site/main.ts)
```

| Piece | Where |
|---|---|
| The tool launcher on every page (add new apps to its `TOOLS`), and its search over everything | `src/lib/ToolLauncher.svelte`, `src/lib/launcherSearch.ts`, icons in `src/lib/bloom/ToolIcon.svelte` |
| The site's colors (Monokai Pro, light and dark) and shared styles | `src/lib/bloom/bloom.css` |
| Home: its words, and the projects and experiences with their ids / the page | `src/lib/home/content.ts` / `src/routes/+page.svelte` |
| The blog: a post's file format and links / finding them in Cosmo, and who may see what / the editor | `src/lib/blog/post.ts` / `src/lib/server/blog/posts.ts` / `src/routes/blog/write/+page.svelte` |
| Databases, file bucket, background tasks | `src/lib/server/platform/platform.ts` |
| How code reaches them (`services().site`, `services().index`, `env('NAME')`), and how tests replace them | `src/lib/server/platform/services.ts` |
| Cookies and JSON answers / hashes and random ids | `src/lib/server/platform/http.ts` / `src/lib/server/platform/crypto.ts` |
| Cosmo's page: the shell and the drive / the rig's disks / the list both use | `src/routes/cosmo/+page.svelte` / `src/lib/cosmo/rig/RigView.svelte` / `src/lib/cosmo/FileList.svelte` |
| Ask, over the notes and everything in Cosmo: the view / its steps (search by words and meaning, ranking, answering) / reading files into passages / pages as the rig's vision model reads them (formulas, handwriting, figures) | `src/lib/search/AskView.svelte` / `src/lib/server/search/ask.ts` (`hybrid.ts`, `vectors.ts`, `rerank.ts`) / `documents.ts`, `extract.ts` (stored by `store.ts` in `index.sqlite`) / `pages.ts` |
| Cosmo's search box: names, and every word in the files with its page | `src/lib/server/cosmo/api/list.ts` / `src/lib/server/search/files.ts` |
| The same search for the rig's chat, as a tool (`chat_tools.py` in nixos) | `passages` in `src/routes/notes/api/+server.ts`, `passagesFor` in `src/lib/server/search/ask.ts` |
| How good Ask's search is, on real questions (in Cosmo: `Homelab/ask-eval.json`; what gets asked is kept in `questions` in `site.sqlite`) | `node scripts/search-eval.ts index.sqlite questions.json` with `OLLAMA_URL` at the rig |
| Class notes: the view `/notes` and Cosmo share / their index of the vault / photos and lectures / what the site may ask the vault's writer (filing, fixing links) | `src/lib/notes/NotesView.svelte` / `src/lib/server/notes/vaultIndex.ts` / `src/lib/server/notes/jobs.ts` / `src/lib/server/notes/vault.ts` |
| What's open in each course, in Cosmo's Notes: recordings without notes, photos that wait, exams / the exam dates the rig's model reads in syllabi and in `Canvas.md` (`cosmo lectures get` writes those) | `src/lib/server/notes/overview.ts` (`recordings.ts`) / `src/lib/server/notes/dates.ts` |
| New lectures by themselves: the laptop fetches them (`cosmo lectures auto`), the site has their notes made | `src/lib/server/notes/arrivals.ts` |
| Cosmo's API: who may ask / what each action does, by topic | `src/routes/cosmo/api/+server.ts` / `src/lib/server/cosmo/api/` |
| Cosmo's folder, and keeping the database in step with it / the same file twice / earlier versions of a file | `src/lib/server/cosmo/tree.ts` / `duplicates.ts` / `versions.ts` |
| Big uploads in parts: browser / the owner's / through links | `src/lib/cosmo/sendParts.ts` / `src/lib/server/cosmo/ownerUploads.ts` / `src/lib/server/cosmo/keys.ts` |
| SQLite wrapper and file store | `src/lib/server/platform/sqlite.ts`, `src/lib/server/platform/fileStore.ts` |
| TeX: a document in Cosmo / with its figures and chapters | `src/lib/tex/cosmoDoc.svelte.ts` / `src/lib/server/studio/texProject.ts` |
| Sign-in (Google, GitHub) and sessions | `src/lib/server/auth/oauth.ts`, `src/lib/server/auth/auth.ts` |
| Studio: the page / its state / converting in the browser / on the rig / each tab's controls | `src/routes/studio/+page.svelte` / `src/lib/studio/studio.svelte.ts` / `convertHere.ts` / `rigConvert.ts` / `PhotoPanel.svelte`, `VideoPanel.svelte`, `AudioPanel.svelte` |
| Rig file browser: who may use it / what may be read | `src/lib/server/rig/files.ts` / `src/lib/server/rig/fs.ts`, run by `server/files/main.ts` |
| Phone alerts about the rig / sending notifications | `src/lib/server/status/alerts.ts` / `src/lib/server/platform/webPush.ts` |
| Status: what the rig says now / what it said before, uptime and disk forecasts / who did what (call `note()` where it happens) / the week's summary / the GPU's queue and reservations / power and cost / storage / the cards and charts | `src/lib/server/status/status.ts` / `history.ts` / `activity.ts` / `weekly.ts` / `gpu.ts` / `power.ts` / `storage.ts` / `src/lib/status/` |
| Schemas: `site.sqlite` (everything real) holds `auth` and `drive`; `index.sqlite` (only what can be rebuilt) holds `index` | `migrations/<schema>/NNNN_name.sql` |

Database columns called `r2_key` are named after Cloudflare storage, where this ran until 2026-12-23. They hold file store keys: a path under `files/`, or `cosmo:<path>` for a file in Cosmo's folder.

## License

Private. Not publicly licensed.
