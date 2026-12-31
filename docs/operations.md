# Operations

What to do when something has to be done by hand. How a part works is at the top of its file ([where to start](../README.md#where-things-are)), what runs on the rig is on [`/status/map`](https://peckhamr.com/status/map/), and the scripts here explain themselves with `--help`.

## When it's down

If the site answers, start at [`/status`](https://peckhamr.com/status): it says what's wrong, and which log to read. If it doesn't, `ssh rig`:

| What you see | Look at |
|---|---|
| "Back soon", and `ssh rig` doesn't answer | The rig is off, restarting or in Windows. Someone at home presses the power button |
| It keeps starting Windows | A Windows update put itself first in the BIOS boot order. Put "Linux Boot Manager" back on top |
| "Back soon", but the rig answers | `systemctl status front-door peckhamr-public cloudflared-rig` |
| Only Cosmo and Status are away | `systemctl status peckhamr`, `journalctl -u peckhamr -e` |
| `peckhamr` says "Dependency failed" | The hard disk isn't mounted, and without it an empty folder would look like an empty Cosmo. `lsblk`, `systemctl status srv-cosmo.mount var-lib-peckhamr-files.mount`. Once it's back: `systemctl start peckhamr` |
| Cosmo's Tailscale address doesn't load | `systemctl status tailscale-serve-site`, and MagicDNS on the device |
| It broke with the last push | `ssh root@rig peckhamr-deploy rollback`, which lasts until the next push. Then `git revert` |
| It broke with the last `reb-rig` | `nixos-rebuild switch --rollback` on the rig, as root |

## Deploy

Push to `master`. Within two minutes the rig builds the newest commit whose tests have passed, and starts it. One that doesn't start goes back by itself. Nothing is built while a game streams.

| To | Do |
|---|---|
| Watch it go live, right away | `npm run deploy` |
| Say OK to a version that waits: it deletes or rewrites data, or changes what reads the rig's disks | `DEPLOY_APPROVE=1 npm run deploy`, on the laptop |
| Skip the tests | `DEPLOY_SKIP_CI=1 npm run deploy`, on the laptop |
| Get the databases from before a migration | `/var/lib/peckhamr-deploy/databases` on the rig, the last three |
| Put the Worker in front live | `scripts/edge.sh deploy`. It isn't part of a push |

## Data

| On the rig | Holds |
|---|---|
| `/srv/cosmo` | Cosmo's files |
| `/srv/vault` | The Obsidian vault |
| `/var/lib/peckhamr/db/site.sqlite` | Everything else that's real: accounts, keys, Cosmo's index, jobs |
| `/var/lib/peckhamr/db/index.sqlite` | What search and notes read. Delete it and it fills again, which takes the GPU a few hours |
| `/var/lib/peckhamr/files` | Nightly dumps of `site.sqlite` (`backups/`, 30 days), photos asked about (`ask/`, not in the dumps), work in progress |
| `/var/lib/magic` | Magic's database |

Once a day the laptop copies all of it to `~/backups`, except the vault, which it has anyway and which is on GitHub too. There's no copy outside the house, on purpose.

**To put something back:** `scripts/restore.sh` lists what there is, and `scripts/restore.sh check` tries it without changing anything. For one file, "Earlier versions" in its menu in Cosmo.

## Secrets

Never in the repo, not even as examples.

| Secret | Lives in |
|---|---|
| The site's: OAuth clients, `RIG_RUNNER_SECRET`, `ORIGIN_SECRET` | `peckhamr-env` in `~/nixos/secrets/rig.yaml` (sops) |
| The runner's token, and its half of `RIG_RUNNER_SECRET` | `~/nixos/secrets/secrets.yaml` (sops). The token can only run jobs |
| The chat's search token | `chat-search-token` in `rig.yaml`. It can only look things up |
| The Worker's `ORIGIN_SECRET`, the same as the site's | Cloudflare. A new one for both: `scripts/edge.sh new-secret` |

A new token for the runner or the chat: `create_token` on `/api/auth`, with `"scopes": "runner"` or `"search"`.
