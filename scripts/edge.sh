#!/usr/bin/env bash
# The Worker in front of peckhamr.com (ops/edge). It isn't part of a push: it goes live from the laptop.
#
#   scripts/edge.sh deploy        its tests, then live
#   scripts/edge.sh log           what it does, live. The last copy looks for changes at :07, :17 and so on, and
#                                 says how many files there are, or why nothing changed
#   scripts/edge.sh forget-copy   starts the last copy over. Until it's whole again, an hour or two, visitors
#                                 get the offline page while the rig is off
#   scripts/edge.sh new-secret    another ORIGIN_SECRET, on the rig and at Cloudflare. The site is away for
#                                 the few seconds between the two
set -euo pipefail
cd "$(dirname "$0")/../ops/edge"
secrets=${EDGE_SECRETS:-$HOME/nixos/secrets/rig.yaml}
die() { printf 'edge: %s\n' "$*" >&2; exit 1; }
settings() { sops -d --extract '["peckhamr-env"]' "$secrets"; }

change_secret() {
	local line new
	new=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
	settings | grep -q '^ORIGIN_SECRET=' || die "no ORIGIN_SECRET in $secrets"
	while IFS= read -r line; do
		if [[ "$line" == ORIGIN_SECRET=* ]]; then line="ORIGIN_SECRET=$new"; fi
		printf '%s\n' "$line"
	done < <(settings) | jq -Rs . | sops set --value-stdin "$secrets" '["peckhamr-env"]'
	[[ "$(settings | sed -n 's/^ORIGIN_SECRET=//p')" == "$new" ]] || die "the new secret didn't get into $secrets"
}

case "${1:-}" in
deploy)
	node --test ./*.test.js
	npx wrangler deploy
	[[ "$(curl -s -o /dev/null -w '%{http_code}' https://peckhamr.com/up)" == 200 ]] || die "https://peckhamr.com/up doesn't answer 200. Is the domain still attached? Cloudflare: Workers, peckhamr-edge, Domains & Routes"
	;;
log) npx wrangler tail peckhamr-edge ;;
forget-copy) npx wrangler kv key delete index --binding COPY --remote ;;
new-secret)
	[[ -z "$(git -C ~/nixos status --porcelain)" ]] || die "$HOME/nixos has changes of its own, which would go live too"
	npx wrangler whoami >/dev/null || die "sign in first: npx wrangler login"
	change_secret
	bash ~/nixos/rebuild.sh rig || echo "edge: the rebuild says it failed; Cloudflare gets the new secret anyway, as the rig may have it" >&2
	settings | sed -n 's/^ORIGIN_SECRET=//p' | npx wrangler secret put ORIGIN_SECRET
	[[ "$(curl -s -o /dev/null -w '%{http_code}' --retry 5 --retry-all-errors https://peckhamr.com/up)" == 200 ]] || die "https://peckhamr.com/up doesn't answer 200: does the rig have the new secret? Run reb-rig"
	;;
-h | --help | "") sed -n '2,/^set /{/^#/s/^# \{0,1\}//p}' ../../scripts/edge.sh ;;
*) die "there's no '$1'. See scripts/edge.sh --help" ;;
esac
