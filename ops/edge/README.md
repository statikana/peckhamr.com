# peckhamr-edge

The Worker in front of peckhamr.com once the site runs on the rig (`~/nixos/modules/rig/website.nix`).

```
visitor -> peckhamr.com (this Worker) -> origin.peckhamr.com (Cloudflare Tunnel `rig`) -> rig :3000
```

- Every request goes to the rig with `X-Origin-Auth`. The rig's Node server (`server/site/main.ts`) redirects anything else that arrives through Cloudflare to peckhamr.com, so `origin.peckhamr.com` can't be used directly.
- If the tunnel or rig is down, this Worker shows an offline page (`503`, JSON for API calls) that reloads every minute.

## Deploy

```bash
cd ops/edge
npx wrangler deploy                  # first time: creates peckhamr-edge on workers.dev only
sops -d --extract '["peckhamr-env"]' ~/nixos/secrets/rig.yaml | sed -n 's/^ORIGIN_SECRET=//p' | npx wrangler secret put ORIGIN_SECRET
```

Test it on its workers.dev URL before moving the domain.

## Cutover

1. In `wrangler.toml` here, uncomment `routes`. In the site's `../../wrangler.toml`, remove its `routes` entry and its cron, so the old Worker neither reclaims the domain nor keeps running maintenance on the old D1 and R2.
2. Remove `peckhamr.com` from the `peckhamr` Worker (dashboard: Workers > peckhamr > Domains & Routes), then `npx wrangler deploy` here.

## Rollback

Move the `peckhamr.com` custom domain back to the `peckhamr` Worker. The old Worker and its D1 and R2 data are untouched, though they lack anything written while the rig served the site.
