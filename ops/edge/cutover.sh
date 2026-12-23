#!/usr/bin/env bash
# One-time switch of peckhamr.com from the Cloudflare Worker to the rig (README.md here).
#
#   1. Final copy of the live data: the four D1 databases, plus any R2 files the rig lacks.
#   2. The rig's site restarts on that data.
#   3. peckhamr.com moves from the `peckhamr` Worker to `peckhamr-edge` (-> tunnel -> rig).
#   4. The TeX runner switches to the new runner secret the rig's site uses.
#
# Writes made on the old Worker between step 1 and step 3 (a minute or two) are lost.
# Rollback: move the peckhamr.com custom domain back to the `peckhamr` Worker in the dashboard.
set -euo pipefail

SITE=$(cd "$(dirname "$0")/../.." && pwd)
NIXOS=$HOME/nixos
ACCOUNT=df2b0690f46ea5628784e8f873181555
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
step() { printf '\n== %s\n' "$*"; }

# Done on 2026-12-23. Do not rerun: it would replace the rig's data with the stale Cloudflare copy.
echo "cutover.sh already ran on 2026-12-23; rerunning would overwrite the rig's data. Edit the script to proceed." >&2
exit 1
read -rp "Move peckhamr.com to the rig now? [y/N] " ok
[[ $ok == [yY]* ]] || exit 1
cd "$SITE"

step "1/5 Exporting the live databases"
mkdir -p "$WORK/db"
for d in auth drive notes magic; do
    npx wrangler d1 export "peckhamr_$d" --remote --output "$WORK/$d.sql" >/dev/null
    node scripts/import-d1-export.mjs "$d" "$WORK/$d.sql" "$WORK/db/$d.sqlite"
done

step "2/5 Copying new files from R2"
ssh root@rig systemctl stop peckhamr # the Tailscale test copy; nothing public yet
rsync -a root@rig:/var/lib/peckhamr/files/ "$WORK/files/"
node scripts/copy-r2-to-disk.mjs cosmo-drive "$WORK/db" "$WORK/files"

step "3/5 Restarting the rig's site on the fresh data"
rsync -a --delete "$WORK/db/" root@rig:/var/lib/peckhamr/db/
rsync -a --delete "$WORK/files/" root@rig:/var/lib/peckhamr/files/
ssh root@rig 'chown -R peckhamr:peckhamr /var/lib/peckhamr && systemctl start peckhamr'
for _ in $(seq 30); do
    curl -sf -o /dev/null https://rig.moose-hoki.ts.net:8443/ && break
    sleep 1
done

step "4/5 Moving peckhamr.com to peckhamr-edge"
TOKEN=$(npx wrangler auth token 2>/dev/null | grep -oE '[A-Za-z0-9._-]{40,}' | tail -1)
DOMAIN_ID=$(curl -s -H "Authorization: Bearer $TOKEN" \
    "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT/workers/domains?hostname=peckhamr.com" |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s).result||[];const m=r.find(x=>x.hostname==="peckhamr.com"&&x.service==="peckhamr");console.log(m?m.id:"")})')
if [[ -n $DOMAIN_ID ]]; then
    curl -sf -X DELETE -H "Authorization: Bearer $TOKEN" \
        "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT/workers/domains/$DOMAIN_ID" >/dev/null
    echo "detached peckhamr.com from the peckhamr Worker"
fi
(cd ops/edge && npx wrangler deploy)

step "5/5 Switching the TeX runner to the new secret"
NEW=$(sops -d --extract '["peckhamr-env"]' "$NIXOS/secrets/rig.yaml" | sed -n 's/^RIG_RUNNER_SECRET=//p')
printf '%s' "$NEW" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.stringify(s)))' |
    sops set --value-stdin "$NIXOS/secrets/secrets.yaml" '["rig-runner-secret"]'
(cd "$NIXOS" && ./rebuild.sh)

step "Checking"
for _ in $(seq 20); do
    hdr=$(curl -sI https://peckhamr.com/ | tr -d '\r' | grep -i '^x-peckhamr-origin' || true)
    [[ -n $hdr ]] && break
    sleep 3
done
if [[ -n $hdr ]]; then
    echo "peckhamr.com is served by the rig."
else
    echo "peckhamr.com isn't answering from the rig yet (DNS/TLS can take a minute); check https://peckhamr.com/"
fi
