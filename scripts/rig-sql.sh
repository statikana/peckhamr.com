#!/usr/bin/env bash
# Read-only SQL on the live databases, on the rig itself (nothing is copied off it).
#   scripts/rig-sql.sh site "SELECT label, expires_at FROM drive_keys"
#   scripts/rig-sql.sh index ".tables"
# Opened with -readonly: the site keeps writing while you look, and nothing here can change it.
# Mind what you print: some tables hold sign-in tokens and key hashes.
set -euo pipefail
db=${1:-}
sql=${2:-}
case "$db" in
site | index) ;;
*)
	echo "usage: scripts/rig-sql.sh site|index \"SQL\"" >&2
	exit 2
	;;
esac
[[ -n "$sql" ]] || { echo "usage: scripts/rig-sql.sh site|index \"SQL\"" >&2; exit 2; }
quoted=$(printf '%q' "$sql")
exec ssh -o BatchMode=yes root@rig "nix shell nixpkgs#sqlite --command sqlite3 -readonly -box /var/lib/peckhamr/db/$db.sqlite $quoted"
