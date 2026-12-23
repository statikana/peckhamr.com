# Operations

Running peckhamr.com in production. For what the site is and how to develop it, see the [README](../README.md).

- [Deploy](#deploy)
- [When something's wrong](#when-somethings-wrong)
- [Where jobs run](#where-jobs-run)
- [Data and migrations](#data-and-migrations)
- [Backups and restore](#backups-and-restore)
- [Rig files](#rig-files)
- [Room in Cosmo](#room-in-cosmo)
- [Edge Worker](#edge-worker)
- [Secrets](#secrets)

## Deploy

```bash
git push && npm run deploy
```

[`scripts/deploy-rig.sh`](../scripts/deploy-rig.sh) waits for GitHub Actions to pass on the pushed commit, pins that commit in `~/nixos`, then builds and restarts the site on the rig. Pending migrations run as it starts.

| Need | Do |
|---|---|
| Deploy without waiting for CI | `DEPLOY_SKIP_CI=1 npm run deploy` |
| Only check CI | `DEPLOY_CHECK_ONLY=1 npm run deploy` |
| Undo a deploy | `git revert` the commit, push, deploy again |
| See which version is live | `/status` |

## When something's wrong

Start at [`/status`](https://peckhamr.com/status). If the site itself is down, `ssh rig`:

| Symptom | Check |
|---|---|
| "Back soon" page | Is the rig on? Then `systemctl status peckhamr cloudflared-rig` |
| Site errors | `journalctl -u peckhamr -e` |
| `peckhamr` won't start: "Dependency failed" | The hard disk isn't mounted: `systemctl status var-lib-peckhamr-files.mount`, `lsblk`. Once it's back, `systemctl start peckhamr` |
| TeX builds stuck | `journalctl -u rig-runner -e` |
| Studio's Rig GPU not available | The laptop has to be on: `systemctl --user status auto-cosmo-daemon` there |
| Domain not attached after an edge deploy | Attach it under Workers > peckhamr-edge > Domains & Routes |

## Where jobs run

| Job | Runs on | Needs |
|---|---|---|
| TeX to PDF | The rig, sandboxed by `rig-runner` | The rig |
| Studio "Rig GPU": convert, transcribe, OCR | The rig's GPU, relayed by the laptop's bridge | The rig and the laptop |
| Studio "Local" | The visitor's browser | Nothing |

TeX jobs are signed by the site and checked by the runner. The limits in `src/lib/server/runnerTicket.ts` and the runner's `src/ticket.rs` have to match.

## Data and migrations

Everything is in `/var/lib/peckhamr` on the rig:

| Path | Disk | Holds |
|---|---|---|
| `db/{auth,drive,notes,magic}.sqlite` | NVMe | The four databases |
| `files/` | 4 TB hard disk (one volume, `rig-hdd`, over two partitions: 3.4 TiB) | Drive files, note images, Studio jobs, database dumps. Stored under hashed names: read them with `scripts/fs-bucket-get.mjs` |

The mount is declared in `~/nixos/hosts/rig/disk.nix`. The site won't start without it, so a missing disk can't look like an empty drive.

To change a schema, add the next numbered file to `migrations/<database>/`. Never edit one that has been applied. Applied ones are tracked in each database's `_peckhamr_migrations` table.

## Backups and restore

| Copy | When | Kept |
|---|---|---|
| SQL dump of every database, in `files/` under `_backups/d1/<date>/` | Nightly, 09:17 UTC | 30 days |
| All of `/var/lib/peckhamr`, to `~/backups/peckhamr` on the laptop | Daily, when both are on. Skipped if the rig's hard disk isn't mounted. Big files (over 100 MB, then 10 MB) are left out if they'd leave the laptop under 15 GB free | Latest only |

The nightly run ([`maintenance.ts`](../src/lib/server/maintenance.ts)) also restores each new dump into an empty database to prove it loads, and prunes old ones only after that. Then it empties 30-day-old trash and clears out expired sessions and abandoned uploads. `/status` shows the last result.

To restore a database, on the laptop:

```bash
cd ~/statikana/peckhamr.com
node scripts/fs-bucket-get.mjs ~/backups/peckhamr/files          # list the dumps
node scripts/fs-bucket-get.mjs ~/backups/peckhamr/files _backups/d1/<date>/peckhamr_drive.sql.gz drive.sql.gz
gunzip drive.sql.gz && nix run nixpkgs#sqlite -- drive.sqlite < drive.sql
scp drive.sqlite root@rig:/tmp/
```

Then on the rig, as root:

```bash
systemctl stop peckhamr
cd /var/lib/peckhamr/db
mkdir -p /root/replaced && mv drive.sqlite* /root/replaced/      # the old -wal and -shm files must go too
install -o peckhamr -g peckhamr -m 640 /tmp/drive.sqlite drive.sqlite
systemctl start peckhamr
```

To restore everything (a reinstall leaves `files/` alone, a dead hard disk doesn't), check that `files/` is mounted, stop the site, copy the laptop's mirror back, and fix the owner. The mirrored databases can be mid-write, so if one won't open, restore it from its dump as above.

```bash
ssh root@rig 'mountpoint /var/lib/peckhamr/files && systemctl stop peckhamr'
rsync -a ~/backups/peckhamr/ root@rig:/var/lib/peckhamr/
ssh root@rig 'chown -R peckhamr:peckhamr /var/lib/peckhamr; systemctl start peckhamr'
```

## Rig files

`/cosmo/rig` shows the rig's own disks, read-only. The site can't read them itself. It asks `rig-files`, a separate service with its own unprivileged user, no network and no way to write (`~/nixos/modules/rig/files.nix`).

| Coming from | Needs |
|---|---|
| Tailscale: `/cosmo/rig/` on `RIG_TAILNET_URL` (set in `files.nix`) | A signed-in session. Google and GitHub can't send you back to that address, so pair each device once |
| peckhamr.com, outside access on | A sign-in from the last 12 hours, with one of the two accounts built into `auth.ts`. Pairing codes, the sync key and accounts linked later don't count |
| peckhamr.com, outside access off | Not possible |

Outside access can only be turned on over Tailscale, and it turns itself off after 12 hours. API tokens never work here.

**What stays closed:** whatever the `rig-files` user can't read (sops secrets, SSH host keys, the site's data), kernel folders, and files named like keys, passwords or browser sign-ins (`isSecret` in `rigFs.ts`). That list goes by name, so it can miss something: add to it when you spot one.

| Symptom | Check |
|---|---|
| "The rig file service isn't running" | `journalctl -u rig-files -e`. It also logs every file it hands out |
| A disk says "Not mounted" | `systemctl status mnt-games.mount` (or `code`, `windows`) |
| The Tailscale address doesn't load | `systemctl status tailscale-serve-site`. The device needs MagicDNS on |

## Room in Cosmo

There's no fixed limit. Uploads, share-link uploads and copies from the rig all stop when the hard disk is down to 5% free (`src/lib/server/driveRoom.ts`).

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
| The site's: OAuth clients, `NOTES_SYNC_KEY`, `RIG_RUNNER_SECRET`, `ORIGIN_SECRET` | sops: `peckhamr-env` in `~/nixos/secrets/rig.yaml` |
| The runner's token and signing secret (same value as `RIG_RUNNER_SECRET`) | sops: `~/nixos/secrets/secrets.yaml` |
| The edge Worker's `ORIGIN_SECRET` (same value as the site's) | `wrangler secret` |

To change `ORIGIN_SECRET`, edit it with `sops ~/nixos/secrets/rig.yaml`, run `reb-rig`, then straight away:

```bash
cd ops/edge
sops -d --extract '["peckhamr-env"]' ~/nixos/secrets/rig.yaml | sed -n 's/^ORIGIN_SECRET=//p' | npx wrangler secret put ORIGIN_SECRET
```

The site is unreachable between those two steps.
