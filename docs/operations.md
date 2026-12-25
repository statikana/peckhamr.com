# Operations

Running peckhamr.com in production. For what the site is and how to develop it, see the [README](../README.md).

- [Deploy](#deploy)
- [When something's wrong](#when-somethings-wrong)
- [Where jobs run](#where-jobs-run)
- [Data and migrations](#data-and-migrations)
- [The vault](#the-vault)
- [Backups and restore](#backups-and-restore)
- [Rig files](#rig-files)
- [Room in Cosmo](#room-in-cosmo)
- [Edge Worker](#edge-worker)
- [Secrets](#secrets)

## Deploy

Push to `master`. Every two minutes the rig asks GitHub for the newest commit, and once its tests have passed it builds that version and switches to it. Pending migrations run as it starts. `npm run deploy` does the same without the wait and shows what happens.

The updater is `peckhamr-deploy` on the rig ([`modules/rig/site/deploy.nix`](https://github.com/statikana/nixos/blob/master/modules/rig/site/deploy.nix)). GitHub has no access to the rig.

- **It doesn't start:** the rig goes back to the version before and leaves the new one alone until the next push.
- **Held until someone says OK:** migrations that delete or rewrite data, and changes to the program that reads the rig's disks (`server/files/`).
- **A game is streaming:** it waits for the end.

A version that failed or is held shows on `/status` and in the [alerts](#alerts).

| Need | Do |
|---|---|
| Watch a push go live | `npm run deploy` |
| Say OK to a held version | `DEPLOY_APPROVE=1 npm run deploy` |
| Deploy without waiting for the tests | `DEPLOY_SKIP_CI=1 npm run deploy` |
| Undo a deploy | `git revert` and push. In a hurry: `ssh root@rig peckhamr-deploy rollback`, which lasts until the next push |
| See which version is live, and since when | `/status`, and its Log |
| See what the updater did | `journalctl -u peckhamr-deploy` on the rig |
| The databases from before a version with migrations | `/var/lib/peckhamr-deploy/databases` on the rig (the last three) |

## When something's wrong

Start at [`/status`](https://peckhamr.com/status), and its Log for when it began: problems, new versions, sign-ins, and what links and tokens were used for (kept 400 days). If the site itself is down, `ssh rig`:

| Symptom | Check |
|---|---|
| "Back soon" page | Is the rig on? Then `systemctl status peckhamr cloudflared-rig` |
| Site errors | `journalctl -u peckhamr -e` |
| `peckhamr` won't start: "Dependency failed" | The hard disk isn't mounted: `systemctl status srv-cosmo.mount var-lib-peckhamr-files.mount`, `lsblk`. Once it's back, `systemctl start peckhamr` |
| TeX builds stuck | `journalctl -u rig-runner -e` |
| Studio says the rig isn't available, or the chat and `opencode` don't answer | Does a game or a reservation have the GPU (`/status`)? If not, `journalctl -u rig-runner -e`, or `-u ollama` |
| The rig is in Windows by itself | A Windows update put itself first in the BIOS boot order. Put "Linux Boot Manager" back on top |
| Domain not attached after an edge deploy | Attach it under Workers > peckhamr-edge > Domains & Routes |

### Alerts

The site checks the rig every minute ([`alerts.ts`](../src/lib/server/status/alerts.ts)) and notifies every device that has notifications turned on, from `/status` or Cosmo's **Links and keys**. One message when a problem starts, one a day while it lasts, one when it's over.

| Problem | When |
|---|---|
| A disk is full | 90% |
| A disk will be full soon | Under three weeks left at the rate it grew over the last three (after a week of readings; one big copy doesn't count) |
| Too hot, for 5 to 10 minutes | GPU 86 °C, processor 88, main disk 80, Cosmo's disk 55 |
| A service isn't running, or any systemd unit failed | After 5 minutes. Ollama may be off while a game or a reservation has the GPU |
| A drive may be failing | Its own health data (SMART) or btrfs error counters, read every half hour |
| Nightly maintenance | A step failed, or it hasn't run for 3 days |
| The laptop's copy | It hasn't worked for 5 days (the laptop reports each one) |
| A new version of the site | It didn't build or start, or it's held |
| New lectures wait for a sign-in | None on Canvas or Leccap for 3 days while a term is on. Said every 4 days |
| The rig's health report is old, or a part of it is missing | After 10 minutes, a part after 30 |

To try it: `systemd-run --unit=alert-test false` on the rig, wait 8 minutes, then `systemctl reset-failed alert-test`.

If the rig, its internet or the site is down, the site can't say so. UptimeRobot watches from outside for that.

On Sunday at 18:00 the same devices get the week in a few lines ([`weekly.ts`](../src/lib/server/status/weekly.ts)): problems, backups, disk growth, jobs, files through links, visitors, power. The same numbers are on top of `/status/log`.

### Where the numbers come from

Three timers on the rig measure things as root and write JSON to `/run/rig-status/`; the site only reads it ([`status.nix`](https://github.com/statikana/nixos/blob/master/modules/rig/status/status.nix)):

| Timer | Every | Writes |
|---|---|---|
| `rig-status` | 30 seconds | `status.json`: load, memory, temperatures, GPU, processor power, services, disks, drive health, and the last speed test |
| `rig-speed` | 4 hours, not while a game streams | `speed.json`: download, upload and reply time against Cloudflare, and how each Tailscale device is reached |
| `rig-storage` | 6 hours | `storage.json`: what fills every disk, snapshots counted by the blocks only they hold, and leftovers that could go. The areas and leftovers are lists at the top of `rig_storage.py` |

Every minute the site writes the ones worth keeping into `readings` in `site.sqlite` ([`history.ts`](../src/lib/server/status/history.ts)): five-minute steps for 3 days, hourly ones for good. Uptime is the share of minutes a service was running while the rig was on; the site's own line also counts the time the rig was off or in Windows. Power at the wall is an estimate: the graphics card's and processor's own numbers, plus 35 W for the rest, over 90% for the power supply. After reading a wall meter once, set `RIG_POWER_BASE_W` (and `RIG_POWER_RATE`, dollars per kWh) in `website.nix`.

## Where jobs run

| Job | Runs on | Needs |
|---|---|---|
| TeX to PDF | The rig, sandboxed by `rig-runner` | The rig |
| Studio "Rig", and in Cosmo Convert (video and audio), Transcribe and Write out its text | The same, in a lane of their own | The rig, and [nobody else on the GPU](#who-gets-the-gpu) |
| Photos of pages and lecture notes, from Cosmo | The same, with the rig's `vault` model. The finished note is handed to the vault service | The same |
| Ask, in Cosmo | The rig's `vault` model, straight from the site | The same |
| New lectures from Canvas and Leccap | The laptop fetches them every hour, with the sign-in Firefox has (`systemctl --user status cosmo-lectures`). Their notes are made on the rig | The laptop plugged in, and a visit to Canvas and Leccap in Firefox now and then. After three days without one in a running term, the phone says so |
| Pages of new PDFs and pictures, read for Ask and search | The rig's `vault` model through `rig-runner`, about 2.5 s a page, behind every other job | The same, and nobody using the chat or `opencode` |
| Exam dates in a new syllabus, for Cosmo's Notes | The same model, once per file, right after search has read it | The same |
| Studio "Local" | The visitor's browser | Nothing |

Jobs are signed by the site and checked by the runner. The limits in `src/lib/server/runner/ticket.ts` and the runner's `src/ticket.rs` have to match. An hour of speech takes a little over a minute.

### Who gets the GPU

Games first, then whoever has reserved it, then local AI and these jobs. While a game streams or a reservation lasts, Ollama is stopped, jobs wait, and the one that was running goes back in the queue. Reserve it on `/status` (GPU, Keep it free), or on the rig:

```bash
gpu                          # what's on it, and who has it until when
gpu reserve 3h training      # at most a day; `gpu release` gives it back early
gpu run python train.py      # waits its turn, has the GPU until the program ends (in tmux, for long ones)
```

`/status` also shows what runs, what waits, and about how long all of it takes. The rig's side is [`gpu.nix`](https://github.com/statikana/nixos/blob/master/modules/rig/gpu/gpu.nix).

## Data and migrations

On the rig:

| Path | Disk | Holds |
|---|---|---|
| `/srv/cosmo` | 4 TB hard disk (one volume, `rig-hdd`, over two partitions: 3.4 TiB) | Cosmo Drive's files, as ordinary files in ordinary folders |
| `/srv/vault` | NVMe | The Obsidian vault, the truth for notes. The site reads its class notes and nothing else ([setup](https://github.com/statikana/nixos/blob/master/modules/rig/vault/default.nix)). `index.sqlite` is an index of it and can be rebuilt |
| `/var/lib/peckhamr/db/site.sqlite` | NVMe | Everything real: accounts, sign-ins, keys, Cosmo's index, jobs, course plans, photos of pages. Backed up nightly |
| `/var/lib/peckhamr/db/index.sqlite` | NVMe | Only what can be rebuilt: the vault's notes, and the passages search and Ask look through. Not backed up: delete it and it fills again on the next start (what the GPU read on pages of PDFs takes it a few hours). Also in `db/`: `magic-service.sqlite`, a nightly copy of Magic's own database (`/var/lib/magic`, [magic.nix](https://github.com/statikana/nixos/blob/master/modules/rig/site/magic.nix)), and retired files kept but no longer opened: `auth.sqlite` and `drive.sqlite` (merged into `site` 2026-12-25), `notes.sqlite` (its real data moved to `site`, the rest became `index` 2026-12-25), `magic.sqlite` |
| `/var/lib/peckhamr/files/` | The same hard disk | Ordinary files in ordinary folders ([`fileStore.ts`](../src/lib/server/platform/fileStore.ts)): `backups/` (database dumps), `studio-jobs/`, `note-uploads/`. `.parts/` holds uploads in progress, `.incoming/` files being written. `.before-plain-folders/` is the index of the hashed layout used until 2026-12-24 |

The mounts are declared in `~/nixos/hosts/rig/disk.nix`. The site won't start without them, so a missing disk can't look like an empty drive.

To change a schema, add the next numbered file to `migrations/<database>/`. Never edit one that has been applied. Applied ones are tracked in each database's `_peckhamr_migrations` table.

## Cosmo's folder

`/srv/cosmo` is the truth. The site, SSH (`ssh rig`, as `ryan`) and the laptop's `~/Cosmo` may all change it, and the site's database follows within a minute, or as soon as someone opens the folder in Cosmo ([`cosmo/tree.ts`](../src/lib/server/cosmo/tree.ts)).

- A file moved or renamed outside the site keeps its share links, star and searchable text.
- A file deleted outside the site skips the trash. If it comes back to the same place within 30 days, its links do too.
- `.trash` holds the site's trash, and `.incoming` holds files being written. Leave both alone. `.cosmo` marks the folder as set up: without it, the site refuses to touch anything.
- **Undo:** snapshots are taken every hour (kept for a day) and every day (kept for 30). One file: "Earlier versions" in its menu, over Tailscale ([`versions.ts`](../src/lib/server/cosmo/versions.ts), read through [`rig-files`](#rig-files)). More: as root, `ls /srv/hdd/snapshots`, then copy what you need back with `cp -a`.

## The vault

`/srv/vault` on the rig is the main copy of the Obsidian vault. The laptop needn't be on for any of this ([setup](https://github.com/statikana/nixos/blob/master/modules/rig/vault/default.nix)).

| What | How |
|---|---|
| The laptop | Syncthing, over Tailscale, both ways within seconds |
| The phone | Obsidian's Remotely Save plugin, over WebDAV on Tailscale |
| GitHub | A commit every 15 minutes, if something changed |
| The site | Reads `classes/` and `Lecture Data/`, and looks for changes every 10 seconds. It can't write |
| The chat models, finished jobs from Cosmo, and links fixed on `/status/links` | `vault-service`, the one program on the rig that writes notes. It backs each note up first, in `/var/lib/vault/service/backups` |

| Symptom | Check |
|---|---|
| An edit doesn't reach the other side | `systemctl status syncthing` on the rig, `systemctl --user status syncthing` on the laptop. Two edits to one note leave a second file with `sync-conflict` in its name |
| A finished note job says the note couldn't be saved | `journalctl -u vault-service -e` |
| A photo of a page is waiting | Cosmo > Photos of pages: it wasn't clear which class or day it's from |
| Undo a change | Obsidian's file recovery, git, or the rig's snapshots: `ls /srv/vault-snapshots` as root, or `/var/lib/vault/versions` |

## Backups and restore

| Copy | When | Kept |
|---|---|---|
| SQL dump of `site.sqlite`, in `files/backups/<date>/` (`index.sqlite` rebuilds itself) | Nightly, 09:17 UTC | 30 days |
| All of `/var/lib/peckhamr`, to `~/backups/peckhamr` on the laptop, and `/srv/cosmo` to `~/backups/cosmo` | Daily, when both are on. Skipped if the rig's hard disk isn't mounted. Without `files/studio-jobs/` (work in progress, kept a week). Big files (over 100 MB, then 10 MB) are left out if they'd leave the laptop under 15 GB free | Latest only |

The nightly run ([`maintenance.ts`](../src/lib/server/platform/maintenance.ts)) also restores each new dump into an empty database to prove it loads, and prunes old ones only after that. Then it empties 30-day-old trash and clears out expired sessions and abandoned uploads. `/status` shows the last result.

To restore a database, on the laptop:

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

To restore everything (a reinstall leaves `files/` alone, a dead hard disk doesn't), check that `files/` is mounted, stop the site, copy the laptop's mirror back, and fix the owner. The mirrored databases can be mid-write, so if one won't open, restore it from its dump as above.

```bash
ssh root@rig 'mountpoint /var/lib/peckhamr/files && mountpoint /srv/cosmo && systemctl stop peckhamr'
rsync -a ~/backups/peckhamr/ root@rig:/var/lib/peckhamr/
rsync -a ~/backups/cosmo/ root@rig:/srv/cosmo/
ssh root@rig 'chown -R peckhamr:peckhamr /var/lib/peckhamr /srv/cosmo; systemctl start peckhamr'
```

## Rig files

"The rig" in Cosmo's sidebar shows the rig's own disks, read-only. The site can't read them itself. It asks `rig-files`, a separate service with its own unprivileged user, no network and no way to write (`~/nixos/modules/rig/site/files.nix`).

| Coming from | Needs |
|---|---|
| Tailscale: `/cosmo/` on `RIG_TAILNET_URL` (set in `files.nix`) | A signed-in session. Google and GitHub can't send you back to that address, so pair each device once |
| peckhamr.com, outside access on | A sign-in from the last 12 hours, with one of the two accounts built into `auth.ts`. Pairing codes, API tokens and accounts linked later don't count |
| peckhamr.com, outside access off | Not possible |

Outside access can only be turned on over Tailscale, and it turns itself off after 12 hours. API tokens never work here.

**What stays closed:** whatever the `rig-files` user can't read (sops secrets, SSH host keys, the site's data), kernel folders, and files named like keys, passwords or browser sign-ins (`isSecret` in `src/lib/server/rig/fs.ts`). That list goes by name, so it can miss something: add to it when you spot one.

| Symptom | Check |
|---|---|
| "The rig file service isn't running" | `journalctl -u rig-files -e`. It also logs every file it hands out |
| A disk says "Not mounted" | `systemctl status mnt-games.mount` (or `code`, `windows`) |
| The Tailscale address doesn't load | `systemctl status tailscale-serve-site`. The device needs MagicDNS on |

## Room in Cosmo

The website takes files of any size the disk has room for. Cloudflare stops a single request at 100 MB, so files over 20 MB are sent in 25 MB parts ([`sendParts.ts`](../src/lib/cosmo/sendParts.ts), [`ownerUploads.ts`](../src/lib/server/cosmo/ownerUploads.ts)). Uploads that were given up on are cleared at night after 12 hours. For a whole folder, `~/Cosmo` on the laptop is easier.

There's no fixed limit. Uploads, share-link uploads and copies from the rig all stop when the hard disk is down to 5% free (`src/lib/server/cosmo/room.ts`).

## Edge Worker

`peckhamr-edge` ([`ops/edge`](../ops/edge)) is the only way in from the internet. It:

- adds a secret header the server checks, so `origin.peckhamr.com` can't be used directly
- passes on the visitor's address and location
- retries page loads for about 3 seconds, which covers a deploy restart, then shows the offline page

It rarely changes, and it deploys separately from the site:

```bash
cd ops/edge && npx wrangler deploy
```

Keep `routes` above `[vars]` in `wrangler.toml`. Below it, TOML reads the domain as a variable and the deploy no longer declares it.

## Secrets

Never in the repo, including examples.

| Secret | Lives in |
|---|---|
| The site's: OAuth clients, `RIG_RUNNER_SECRET`, `ORIGIN_SECRET` | sops: `peckhamr-env` in `~/nixos/secrets/rig.yaml` |
| The runner's token and signing secret (same value as `RIG_RUNNER_SECRET`) | sops: `~/nixos/secrets/secrets.yaml`. The token has the scope `runner`: it can only claim jobs, read the file of one that's running, and hand in results ([`runner/api.ts`](../src/lib/server/runner/api.ts)). Make a new one with `create_token` and `"scopes": "runner"` on `/api/auth` |
| What the chat on the rig searches with | sops: `chat-search-token` in `~/nixos/secrets/rig.yaml`, a token with the scope `search`: it can look things up in notes and files, and nothing else |
| The edge Worker's `ORIGIN_SECRET` (same value as the site's) | `wrangler secret` |

To change `ORIGIN_SECRET`, edit it with `sops ~/nixos/secrets/rig.yaml`, run `reb-rig`, then straight away:

```bash
cd ops/edge
sops -d --extract '["peckhamr-env"]' ~/nixos/secrets/rig.yaml | sed -n 's/^ORIGIN_SECRET=//p' | npx wrangler secret put ORIGIN_SECRET
```

The site is unreachable between those two steps.
