# peckhamr-edge

The Worker in front of peckhamr.com once the site runs on the rig (`~/nixos/modules/rig/website.nix`).

```
visitor -> peckhamr.com (this Worker) -> origin.peckhamr.com (Cloudflare Tunnel `rig`) -> rig :3000
```

- Every request goes to the rig with `X-Origin-Auth`. The rig's Node server (`server/site/main.ts`) redirects anything else that arrives through Cloudflare to peckhamr.com, so `origin.peckhamr.com` can't be used directly.
- If the tunnel or rig is down, this Worker shows an offline page (`503`, JSON for API calls) that reloads every minute.

## Deploy

Rarely needed (the site itself deploys to the rig with `npm run deploy`):

```bash
cd ops/edge
npx wrangler deploy
# only if the secret changes; same value as the rig's (sops, peckhamr-env):
sops -d --extract '["peckhamr-env"]' ~/nixos/secrets/rig.yaml | sed -n 's/^ORIGIN_SECRET=//p' | npx wrangler secret put ORIGIN_SECRET
```

`wrangler.toml` here holds the `peckhamr.com` custom domain. If a deploy ever leaves the domain
unattached (it happened once, during the move), attach it to `peckhamr-edge` under
Workers > peckhamr-edge > Domains & Routes.

## The move (2026-12-23)

`cutover.sh` did it once: final copy of the live D1 and R2 data to the rig, restart the site there,
move the domain from the old `peckhamr` Worker to this one, and switch the TeX runner's secret.
Kept for reference; don't rerun it (it would overwrite the rig's data with the stale Cloudflare copy).

## Rollback

Move the `peckhamr.com` custom domain back to the `peckhamr` Worker (dashboard: Workers > peckhamr >
Domains & Routes). Its D1 and R2 data are as of the move, so anything written on the rig since is
missing there.
