# peckhamr.com

My website and the apps on it. SvelteKit, Svelte 5 and TypeScript under Node 24, on a server at home (the "rig"). Cloudflare only sits in front.

| Looking for | Go to |
|---|---|
| "It's down", deploys, putting a backup back, secrets | [docs/operations.md](docs/operations.md) |
| Rules for coding agents | [CLAUDE.md](CLAUDE.md) |
| The server's config | [statikana/nixos](https://github.com/statikana/nixos), `modules/rig/`. What runs there right now: `/status/map` |
| The Magic rules engine | [statikana/magic-engine](https://github.com/statikana/magic-engine) |

## What's on it

| Path | What |
|---|---|
| `/`, `/work/<id>`, `/resume` | Who I am, a page for each project and job, the résumé |
| `/blog` | Posts, as Markdown files in Cosmo's `Blog` folder. I write them at `/blog/write` or in any editor |
| `/notes` | Class notes from my Obsidian vault, read-only. Private, except those with a `published:` day |
| `/courses` | UMich course planner. A repo and service of its own: [statikana/courses](https://github.com/statikana/courses) |
| `/studio` | Change pictures and PDFs step by step and draw on them, in the browser. Convert, trim and transcribe video and sound, there or on the rig |
| `/tex` | LaTeX editor with a live preview, and PDFs built on the rig. For me also from a photo of handwriting |
| `/magic` | Commander with friends. A service of its own: this site passes requests on and signs players in |
| `/terminal` | The site as a shell |
| `/cosmo` | My files: share and upload links, search inside them, shared clipboard, class notes, and Ask, which answers questions from all of it, or about one file, folder or photo, and keeps them. Also shows the rig's disks. Only for me, and for people with a link |
| `/cosmo/recipes` | A recipe from any page without the page: ingredients and steps in the units you measure with, for as many as you cook for. Only for me |
| `/cosmo/capture` | Talk, take a photo or pick a file, and it's in Cosmo's `Inbox`. Works without a connection and sends later. Only for me |
| `/status` | How the rig is doing: health, power, storage, visitors, the GPU's queue, and a map of what runs there. Runs: my own scripts on the rig, and restarting things, over Tailscale. Only for me |

## Develop

```bash
npm install
npm run dev       # data goes in ./.data
npm run verify    # types and tests
npm run walk      # after a build: the main pages in a real browser, on made-up data (test/browser)
npm run preview   # production build on ./.data, port 3000
```

I work on it on the rig (`ssh dev@rig`, then `work`), or on the laptop when the rig is away. On the rig, pick a port from 3900 to 5999: `PORT=3919 npm run preview`.

Local secrets go in `.env`. `PECKHAMR_DATA` picks another data folder. Pushing to `master` [puts it live](docs/operations.md#deploy).

| To | Run |
|---|---|
| Look at the live databases, read-only | `scripts/rig-sql.sh site "SELECT ..."` (or `index`) |
| Put a backup back, or see what there is | `scripts/restore.sh` |
| The Worker in front: put it live, watch it, a new secret | `scripts/edge.sh` |
| Measure Ask's search on real questions | `node scripts/search-eval.ts index.sqlite questions.json`, with `OLLAMA_URL` at the rig (the questions: `Homelab/ask-eval.json` in Cosmo) |
| Work on the rig's part of Cosmo | `RIG_FILES_SOCKET=.data/rig.sock node server/files/main.ts`, then `RIG_FILES_SOCKET=.data/rig.sock RIG_ACCESS_LOCAL=1 npm run dev` |

## Where things are

```
visitor -> peckhamr.com          Cloudflare Worker "peckhamr-edge" (ops/edge)
        -> origin.peckhamr.com   Cloudflare Tunnel, outbound only: no open ports
        -> rig 127.0.0.1:3000    the front door (Caddy): /courses to the planner, strangers to
        -> rig 127.0.0.1:3004    the public pages: node build/server.mjs, which can read only what's
                                 published. /cosmo, /status, /magic, the APIs and anyone signed in to
        -> rig 127.0.0.1:3003    the private site: the same build with everything (server/site/main.ts)
Tailscale -> rig 127.0.0.1:3001  the private site, with the rig's disks and no sign-in
```

Pages are in `src/routes/<app>`, what they use in `src/lib/<app>`, server code in `src/lib/server/<area>`. Most files say what they do at the top. Where to start:

| About | Start at |
|---|---|
| The front page's words, projects and jobs | `src/lib/home/content.ts` |
| Colors (Monokai Pro) and shared styles | `src/lib/bloom/bloom.css` |
| The launcher (Ctrl K); new apps go in its `TOOLS` | `src/lib/ToolLauncher.svelte` |
| Databases, files, settings, and replacing them in tests | `src/lib/server/platform/services.ts` |
| Schemas | `migrations/`: `auth` and `drive` make up `site.sqlite`, `index` is `index.sqlite` |
| Sign-in, and who Tailscale vouches for | `src/lib/server/auth/`, `door.ts` in it |
| Cosmo's folder and its index / its API | `src/lib/server/cosmo/tree.ts` / `src/lib/server/cosmo/api/` |
| The rig's disks | `src/lib/server/rig/`, `server/files/main.ts` |
| Studio: an action for pictures / how a stack is carried out | a file in `src/lib/studio/stack/actions/`, listed in its `index.ts` / `src/lib/studio/stack/engine/serve.ts` |
| Studio: video and sound, from the stack to what ffmpeg is told / what the rig can do of it | `src/lib/studio/stack/media/plan.ts` / `rig.ts` |
| Notes: reading the vault / new lectures, photos of pages | `src/lib/server/notes/vaultIndex.ts` / `arrivals.ts`, `jobs.ts` |
| Recipes: getting one / what it's kept as / units | `src/lib/server/recipes/read.ts` / `src/lib/recipes/recipe.ts` / `measure.ts` |
| Ask and search | `src/lib/server/search/ask.ts`; what's kept, and answers that go on by themselves: `conversations.ts` |
| Jobs for the rig (TeX, media, notes) | `src/lib/server/runner/queue.ts` |
| My own scripts on the rig (Cosmo's `Runs` folder) | `src/lib/server/runner/runs.ts`, and what runs them: `modules/rig/runs/` in nixos |
| Status and phone alerts | `src/lib/server/status/status.ts`, `alerts.ts`; from other programs on the rig, `notices.ts` |
| The blog's file format / who sees what | `src/lib/blog/post.ts` / `src/lib/server/blog/posts.ts` |
| What the public pages can read | `src/lib/server/public/publish.ts` |

Database columns called `r2_key` hold file store keys: a path under `files/`, or `cosmo:<path>` for a file in Cosmo. The name is from when this ran on Cloudflare.

## License

None. You're welcome to read the code, but it isn't licensed for reuse.
