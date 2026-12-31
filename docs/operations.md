# Operations

Running peckhamr.com on the rig. What the site is and how to work on it: the [README](../README.md).

- [Deploy](#deploy)
- [When something's wrong](#when-somethings-wrong)
- [Where jobs run](#where-jobs-run)
- [Data and migrations](#data-and-migrations)
- [Cosmo's folder](#cosmos-folder)
- [The vault](#the-vault)
- [Backups and restore](#backups-and-restore)
- [Rig files](#rig-files)
- [Edge Worker](#edge-worker)
- [Secrets](#secrets)

## Deploy

Push to `master`. The rig looks at GitHub every two minutes, and builds and starts the newest commit once its tests have passed. Migrations run as it starts. GitHub has no access to the rig ([`deploy.nix`](https://github.com/statikana/nixos/blob/master/modules/rig/site/deploy.nix)).

- **If it doesn't start,** the rig goes back to the version before, and skips the new one until the next push.
- **Some changes wait for an OK:** migrations that delete or rewrite data, and changes to the program that reads the rig's disks (`server/files/`).
- **While a game streams,** nothing is built.
- **On the rig,** where the site is worked on as the user `dev`, `npm run deploy` works too, but giving an OK and skipping the tests only work from the laptop ([`dev.nix`](https://github.com/statikana/nixos/blob/master/modules/rig/dev/dev.nix)).

A version that failed or waits shows on `/status` and sends an [alert](#alerts).

| To | Do |
|---|---|
| Watch a push go live, without the two minutes | `npm run deploy` |
| Say OK to a version that waits | `DEPLOY_APPROVE=1 npm run deploy` |
| Skip the tests | `DEPLOY_SKIP_CI=1 npm run deploy` |
| Undo a deploy | `git revert` and push. In a hurry: `ssh root@rig peckhamr-deploy rollback`, which lasts until the next push |
| See what the updater did | `journalctl -u peckhamr-deploy` on the rig |
| Get the databases from before a migration | `/var/lib/peckhamr-deploy/databases` on the rig, the last three |

## When something's wrong

Start at [`/status`](https://peckhamr.com/status), and its Log for when it began. If the site itself is down, `ssh rig`:

| Symptom | Check |
|---|---|
| "Back soon" page | Is the rig on? Then `systemctl status front-door peckhamr-public cloudflared-rig`. Only Cosmo or Status is away: `systemctl status peckhamr` |
| Site errors | `journalctl -u peckhamr -e` |
| Search, notes or Cosmo's list don't follow changes | "What the site does by itself" on `/status` says which task fails, and why |
| `peckhamr` won't start: "Dependency failed" | The hard disk isn't mounted: `systemctl status srv-cosmo.mount var-lib-peckhamr-files.mount`, `lsblk`. Once it's back, `systemctl start peckhamr` |
| TeX or Studio jobs stuck, or no answer from the chat, Ask or `opencode` | Does a game, a reservation or a run have the GPU (`/status`)? If not, `journalctl -u rig-runner -e`, or `-u ollama` |
| A note job says the note couldn't be saved | `journalctl -u vault-service -e` |
| A note edited on one side doesn't reach the other | `systemctl status syncthing` on the rig, `systemctl --user status syncthing` on the laptop |
| The site can't connect to another program on the rig ("fetch failed", refused at once) | The rig's firewall allows it Magic, Ollama and the internet only: `rig.walls` in nixos, `modules/rig/system/home-walls.nix` |
| "The rig file service isn't running" | `journalctl -u rig-files -e` |
| A disk in the rig's files says "Not mounted" | `systemctl status mnt-games.mount` (or `code`, `windows`) |
| Cosmo's Tailscale address doesn't load | `systemctl status tailscale-serve-site`. The device needs MagicDNS on |
| The rig starts Windows by itself | A Windows update put itself first in the BIOS boot order. Put "Linux Boot Manager" back on top |

### Alerts

The site checks the rig every minute and notifies the devices that have notifications turned on (on `/status`, or in Cosmo under Links and keys): once when a problem starts, now and then while it lasts, once when it's over. What counts as a problem, and after how long, is in [`alerts.ts`](../src/lib/server/status/alerts.ts). On Sundays at 18:00 they get a summary of the week. Another program on the rig can notify them too, by leaving a file in `/run/rig-notices`: [`notices.ts`](../src/lib/server/status/notices.ts).

UptimeRobot watches from outside, since the site can't report that it's down itself.

To try it: `systemd-run --unit=alert-test false` on the rig, wait 8 minutes, then `systemctl reset-failed alert-test`.

The numbers come from three timers on the rig, `rig-status`, `rig-speed` and `rig-storage` ([`status.nix`](https://github.com/statikana/nixos/blob/master/modules/rig/status/status.nix)). Power at the wall is an estimate: after reading a wall meter once, set `RIG_POWER_BASE_W` (and `RIG_POWER_RATE`, dollars per kWh) in `website.nix`.

## Where jobs run

| Job | Runs on |
|---|---|
| TeX to PDF; Studio on the rig; converting, transcribing and reading text in Cosmo | The rig, sandboxed by [`rig-runner`](../src/lib/server/runner/queue.ts) |
| Notes from photos of pages and from lectures, reading PDF pages for search | The same, with the rig's `vault` model. Finished notes go to the vault service |
| Ask, exam dates out of a syllabus | The `vault` model, straight from the site |
| Fetching new lectures from Canvas and Leccap | The laptop, every hour while plugged in, with Firefox's sign-in (`systemctl --user status cosmo-lectures`) |
| Studio in the browser | The visitor's browser |

The site signs each job and the runner checks it. The limits in `src/lib/server/runner/ticket.ts` and the runner's `src/ticket.rs` have to match.

**Who gets the GPU:** games, then whoever reserved it, then local AI and jobs. During a game or a reservation Ollama is stopped and jobs wait. Reserve it on `/status`, or with `gpu` on the rig (`gpu --help`).

**Runs** (`/status/runs/`, over Tailscale only): scripts from Cosmo's `Runs/<name>/` folders, each in a sandbox that sees its own folder, the internet and the GPU. The site leaves a request in `/run/rig-runs/ask`, and `rig-runs` checks and carries it out ([`rig_runs.py`](https://github.com/statikana/nixos/blob/master/modules/rig/runs/rig_runs.py) says how). One with the GPU counts as a reservation, but makes way for jobs asked for by hand; batches wait until 3 to 6 at night. It starts again after a game or a reboot. A script that doesn't start: `journalctl -u rig-runs -e`.

## Data and migrations

On the rig:

| Path | Disk | Holds |
|---|---|---|
| `/srv/cosmo` | 4 TB hard disk | Cosmo's files |
| `/srv/vault` | NVMe | The Obsidian vault |
| `/var/lib/peckhamr/db/site.sqlite` | NVMe | Everything real: accounts, sign-ins, keys, Cosmo's index, jobs, photos of pages, readings |
| `/var/lib/peckhamr/db/index.sqlite` | NVMe | What can be rebuilt: the notes' index and what search reads. Delete it and it fills again, which takes the GPU a few hours |
| `/var/lib/peckhamr/files/` | 4 TB hard disk | Database dumps (`backups/`), work in progress for Studio and notes |
| `/srv/public` | NVMe | Copies of what's published: posts, notes and their pictures. The private site (`peckhamr`) fills it, and it's all the public one (`peckhamr-public`) can read. Something published or taken back takes up to a minute |
| `/var/lib/magic` | NVMe | Magic's own database, copied every night to `db/magic-service.sqlite` |

`auth`, `drive`, `notes` and `magic.sqlite` in `db/` are retired: kept as a way back, no longer opened.

The site doesn't start without the hard disk, so a missing disk can't look like an empty drive.

To change a schema, add the next numbered file to `migrations/<schema>/`. Never edit one that has been applied.

## Cosmo's folder

`/srv/cosmo` is the truth. The site, SSH (as `ryan`) and the laptop's `~/Cosmo` may all change it, and the site follows within a minute.

- A file moved or renamed outside the site keeps its links, star and text.
- A file deleted outside the site skips the trash. If it comes back within 30 days, so do its links.
- Leave `.trash`, `.incoming` and `.cosmo` alone. Without `.cosmo`, the site refuses to touch anything.
- **Undo:** snapshots are taken every hour (kept for a day) and every day (kept for 30). One file: "Earlier versions" in its menu, over Tailscale. More: `ls /srv/hdd/snapshots` as root, then copy back with `cp -a`.
- **Room:** uploads stop when the disk is down to 5% free. Cloudflare stops requests over 100 MB, so big files are sent in parts.
- **`Blog/` is public** as soon as a file in it has a `published:` day that has come, with the pictures it shows ([format](../src/lib/blog/post.ts)).

## The vault

`/srv/vault` on the rig is the main copy of the Obsidian vault ([setup](https://github.com/statikana/nixos/blob/master/modules/rig/vault/default.nix)).

| What | How |
|---|---|
| The laptop | Syncthing, over Tailscale, both ways |
| The phone | Obsidian's Remotely Save plugin, WebDAV over Tailscale |
| GitHub | A commit every 15 minutes, if something changed |
| The site | Reads `classes/` and `Lecture Data/`. It can't write |
| The chat, jobs from Cosmo, links fixed on `/status/links` | `vault-service`, the only program on the rig that writes notes. It backs each one up first, in `/var/lib/vault/service/backups` |

- Two edits to one note at the same time leave a second file with `sync-conflict` in its name.
- A photo of a page waits in Cosmo, Photos of pages, when its class or day isn't clear.
- **Undo:** Obsidian's file recovery, git, or the rig's snapshots (`ls /srv/vault-snapshots` as root, or `/var/lib/vault/versions`).

## Backups and restore

| Copy | When | Kept |
|---|---|---|
| A dump of `site.sqlite` in `files/backups/<date>/`. Each one is loaded once to prove it works | Nightly, 09:17 UTC | 30 days |
| `/var/lib/peckhamr` and `/srv/cosmo` on the laptop, in `~/backups` | Daily, when both are on. If the laptop would get under 15 GB free, files over 100 MB are left out, then those over 10 MB | The latest |

There's no copy outside the house, on purpose (the vault is also on GitHub). `/status` shows how the last ones went.

To restore the database, on the laptop:

```bash
ls ~/backups/peckhamr/files/backups/                              # one folder a day
gunzip -c ~/backups/peckhamr/files/backups/<date>/peckhamr_site.sql.gz > site.sql
nix run nixpkgs#sqlite -- site.sqlite < site.sql
scp site.sqlite root@rig:/tmp/
```

Then on the rig, as root:

```bash
systemctl stop peckhamr
cd /var/lib/peckhamr/db
mkdir -p /root/replaced && mv site.sqlite* /root/replaced/       # the old -wal and -shm files must go too
install -o peckhamr -g peckhamr -m 640 /tmp/site.sqlite site.sqlite
systemctl start peckhamr
```

To restore everything, for example after the hard disk died:

```bash
ssh root@rig 'mountpoint /var/lib/peckhamr/files && mountpoint /srv/cosmo && systemctl stop peckhamr'
rsync -a ~/backups/peckhamr/ root@rig:/var/lib/peckhamr/
rsync -a ~/backups/cosmo/ root@rig:/srv/cosmo/
ssh root@rig 'chown -R peckhamr:peckhamr /var/lib/peckhamr /srv/cosmo; systemctl start peckhamr'
```

The copied databases can be mid-write. If one doesn't open, restore it from its dump as above.

## Rig files

"The rig" in Cosmo shows the rig's own disks, read-only. The site can't read them itself: it asks `rig-files`, a service with its own user, no network and no way to write ([`files.nix`](https://github.com/statikana/nixos/blob/master/modules/rig/site/files.nix)).

| Coming from | Needs |
|---|---|
| Tailscale, at `/cosmo/` on `RIG_TAILNET_URL` | Nothing: Tailscale says whose device it is, and the rig's own account is Ryan (`auth/door.ts`). Under Account, a device can have peckhamr.com/cosmo and /status open there |
| peckhamr.com | Outside access turned on, and a sign-in from the last 12 hours with one of the owner's built-in accounts. Pairing codes and accounts linked later don't count |

Outside access can only be turned on over Tailscale, and turns itself off after 12 hours. API tokens never work here.

Closed to everyone: what the `rig-files` user can't read (secrets, host keys, the site's data), kernel folders, and files named like keys, passwords or browser sign-ins. That last list goes by name (`isSecret` in `src/lib/server/rig/fs.ts`), so add to it when it misses something.

## Edge Worker

`peckhamr-edge` ([`ops/edge`](../ops/edge)) is the only way in from the internet. It adds a secret header the server checks, passes on the visitor's address, and retries page loads for a few seconds during a deploy. While the rig is off, visitors see the last copy of the public pages, and an offline page for everything else.

It deploys separately from the site:

```bash
node --test ops/edge/*.test.js
cd ops/edge && npx wrangler deploy
```

If the domain isn't attached afterwards, attach it under Workers > peckhamr-edge > Domains & Routes. Keep `routes` above `[vars]` in `wrangler.toml`, or that happens.

For the uptime monitor there's `https://peckhamr.com/up`: 200 only when the rig itself answers, 503 otherwise, never from the copy.

### The last copy

[`last-copy.js`](../ops/edge/last-copy.js) keeps the front page, `/work/`, `/resume/`, `/blog/` and `/terminal/` in Workers KV, with their pictures, scripts, styles and fonts. Every hour the Worker asks the site for them, without a cookie, and writes what changed. A deploy takes it an hour or two to follow, a look that fails changes nothing, and a post that's taken back leaves with the next look.

- **What may get in** is the list at the top of that file, and only what the site shows everyone. A new public page needs a line there.
- **To see it work:** `npx wrangler tail peckhamr-edge` in `ops/edge`, at :07, :17 and so on. It says how many files there are, or why nothing changed.
- **To start over:** `npx wrangler kv key delete index --binding COPY --remote`. The next looks fill it again, and until then visitors get the offline page.
- It stays within Cloudflare's free plan. The counts are in the file.

**Setting it up** (once): `npx wrangler kv namespace create last-copy` in `ops/edge`, put the id it prints in `wrangler.toml`, deploy, and point UptimeRobot at `/up`. After an hour or two the copy is whole.

## Secrets

Never in the repo, not even as examples.

| Secret | Lives in |
|---|---|
| The site's: OAuth clients, `RIG_RUNNER_SECRET`, `ORIGIN_SECRET` | sops: `peckhamr-env` in `~/nixos/secrets/rig.yaml` |
| The runner's token and signing secret (the same as `RIG_RUNNER_SECRET`) | sops: `~/nixos/secrets/secrets.yaml`. The token can only run jobs |
| The chat's search token | sops: `chat-search-token` in `rig.yaml`. It can only look things up in notes and files |
| The edge Worker's `ORIGIN_SECRET` (the same as the site's) | `wrangler secret` |

New tokens for the runner or the chat: `create_token` on `/api/auth`, with `"scopes": "runner"` or `"search"`.

To change `ORIGIN_SECRET`, edit it with `sops ~/nixos/secrets/rig.yaml`, run `reb-rig`, then straight away:

```bash
cd ops/edge
sops -d --extract '["peckhamr-env"]' ~/nixos/secrets/rig.yaml | sed -n 's/^ORIGIN_SECRET=//p' | npx wrangler secret put ORIGIN_SECRET
```

The site is unreachable between those two steps.
