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

`./cutover.sh` (once): final copy of the live D1 and R2 data to the rig, restart the rig's site,
move the peckhamr.com custom domain from the `peckhamr` Worker to this one, and switch the TeX
runner to the new runner secret. The site's own `wrangler.toml` no longer claims the domain or
runs the cron, so redeploying the old Worker can't take peckhamr.com back.

## Rollback

Move the `peckhamr.com` custom domain back to the `peckhamr` Worker (dashboard: Workers > peckhamr >
Domains & Routes, or uncomment `routes` in the site's `wrangler.toml` and `npm run deploy:cloudflare`).
Its D1 and R2 data are as they were at cutover, so anything written on the rig since is missing there.
