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

A one-time script (`cutover.sh`, removed afterwards; see git history) copied the live D1 and R2 data
to the rig, restarted the site there, moved the domain from the old `peckhamr` Worker to this one, and
switched the TeX runner's secret.

## No rollback to Workers

The site's Cloudflare build was removed on 2026-12-23. The old `peckhamr` Worker on workers.dev, its
D1 databases and R2 bucket still exist with data as of the move, but nothing deploys to them. If the
rig is down for long, this Worker's offline page is what visitors get.
