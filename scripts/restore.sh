#!/usr/bin/env bash
# Puts data back on the rig from a backup. From the laptop, where the only other copy is.
#
#   scripts/restore.sh                  what there is to go back to
#   scripts/restore.sh check [DAY]      tries that day's copy in a scratch folder on the rig, and says how it
#                                       differs from what's live. Changes nothing
#   scripts/restore.sh site [DAY]       the site's database (accounts, links, Cosmo's index, jobs)
#   scripts/restore.sh magic            Magic's database (decks, games), from last night's copy
#   scripts/restore.sh everything       all files and databases, onto a new hard disk. With --dry-run it
#                                       only says how much that is
#
# DAY is a folder in ~/backups/peckhamr/files/backups, like 2026-12-30; the newest if you don't say.
# What's replaced is kept on the rig in /root/replaced, and comes back by itself if the service doesn't
# start on what was restored. It asks before it changes anything (RESTORE_YES=1: it doesn't).
#
# One file in Cosmo, or a note, needs none of this: "Earlier versions" in its menu over Tailscale, the
# hourly snapshots (/srv/hdd/snapshots and /srv/vault-snapshots on the rig, as root), or Obsidian.
set -euo pipefail

copy=${RESTORE_FROM:-$HOME/backups}
dumps=$copy/peckhamr/files/backups
say() { printf '%s\n' "$*"; }
die() { printf 'restore: %s\n' "$*" >&2; exit 1; }
rig() { ssh -o BatchMode=yes -o ConnectTimeout=10 root@rig "$@"; }
sure() {
	[[ "${RESTORE_YES:-}" == 1 ]] && return
	local answer
	read -rp "$1 Type yes: " answer
	[[ "$answer" == yes ]] || die "nothing changed"
}

# On the rig, as root: `swap NEW LIVE SERVICE OWNER HEALTH`. Compares, then puts NEW where LIVE is. With
# SERVICE `none` nothing is stopped or started, which is how `check` tries it.
on_rig=$(
	cat <<'RIG'
set -euo pipefail
kept=/root/replaced tries=45
tables() { sqlite3 -readonly "$1" "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name"; }
count() { sqlite3 -readonly "$1" "SELECT COUNT(*) FROM \"$2\"" 2>/dev/null || echo -; }
compare() { # NEW LIVE
	[[ "$(sqlite3 -readonly "$1" 'PRAGMA integrity_check')" == ok ]] || { echo "restore: the copy is damaged" >&2; exit 1; }
	[[ -e "$2" ]] || { echo "There's no live one to compare with."; return; }
	local t new live same=0
	while read -r t; do
		new=$(count "$1" "$t") live=$(count "$2" "$t")
		if [[ "$new" == "$live" ]]; then same=$((same + 1)); else printf '  %-28s %8s in the copy, %8s live\n' "$t" "$new" "$live"; fi
	done < <({ tables "$1"; tables "$2"; } | sort -u)
	echo "  $same tables have as many rows in both."
}
healthy() {
	for _ in $(seq "$tries"); do
		curl -fsS -m 3 -o /dev/null "$1" 2>/dev/null && return 0
		sleep 2
	done
	return 1
}
swap() { # NEW LIVE SERVICE OWNER HEALTH
	local old
	mkdir -p "$kept"
	old=$(mktemp -d "$kept/$(basename "$2" .sqlite)-$(date +%F-%H%M)-XXXX")
	[[ "$3" == none ]] || systemctl stop "$3"
	# The -wal and -shm files belong to the old one: with a new database they'd ruin it.
	find "$(dirname "$2")" -maxdepth 1 -name "$(basename "$2")*" -exec mv -t "$old" {} +
	install -o "$4" -g "$(id -gn "$4")" -m 640 "$1" "$2"
	if [[ "$3" != none ]]; then
		systemctl start "$3" || true
		if ! healthy "$5"; then
			systemctl stop "$3" || true
			rm -f "$2" "$2-wal" "$2-shm"
			find "$old" -type f -exec cp -a -t "$(dirname "$2")" {} +
			systemctl start "$3"
			echo "restore: $3 doesn't start on it, so the one from before is back. Why: journalctl -u $3 -e" >&2
			exit 1
		fi
	fi
	echo "Done. What was there is in $old"
}
RIG
)

newest() { find "$dumps" -maxdepth 1 -name '20*' -printf '%f\n' | sort | tail -1; }
# The dump of that day as a database on the rig; prints where. Its own copy if it has it, else the laptop's.
load_dump() {
	local day=$1 file=peckhamr_site.sql.gz there
	[[ "$day" =~ ^20[0-9-]{8}$ ]] || die "a day looks like 2026-12-30"
	there=/var/lib/peckhamr/files/backups/$day/$file
	if ! rig "test -s $there"; then
		[[ -s "$dumps/$day/$file" ]] || die "there's no dump of $day, here or on the rig"
		there=$(rig 'mktemp /var/tmp/restore-XXXXXX.sql.gz')
		scp -q "$dumps/$day/$file" "root@rig:$there"
	fi
	rig "set -euo pipefail; umask 077; d=\$(mktemp -d /var/tmp/restore-XXXXXX); gunzip -c $there | sqlite3 \$d/new.sqlite; echo \$d"
}

case "${1:-}" in
"")
	say "The site's database, one dump a night:"
	find "$dumps" -maxdepth 1 -name '20*' -printf '  %f\n' | sort
	say "Magic's database: $(date -r "$copy/peckhamr/db/magic-service.sqlite" '+%F %H:%M')"
	say "Everything, as the laptop last copied it: $(systemctl --user show peckhamr-backup -p ExecMainExitTimestamp --value)"
	say "How to go back to one: scripts/restore.sh --help"
	;;
check)
	day=${2:-$(newest)}
	dir=$(load_dump "$day")
	trap 'rig "rm -rf $dir"' EXIT
	say "The dump of $day loads. Against what's live:"
	rig "bash -s" <<<"$on_rig
compare $dir/new.sqlite /var/lib/peckhamr/db/site.sqlite
sqlite3 -readonly /var/lib/peckhamr/db/site.sqlite '.backup $dir/live.sqlite'
swap $dir/new.sqlite $dir/live.sqlite none peckhamr - >$dir/said
[[ \$(count $dir/live.sqlite drive_files) == \$(count $dir/new.sqlite drive_files) ]]
rm -rf \"\$(sed 's/.* is in //' $dir/said)\""
	say "Putting it in place worked too, in a scratch folder. Nothing live has changed."
	;;
site)
	day=${2:-$(newest)}
	dir=$(load_dump "$day")
	trap 'rig "rm -rf $dir"' EXIT
	say "The dump of $day against what's live:"
	rig "bash -s" <<<"$on_rig
compare $dir/new.sqlite /var/lib/peckhamr/db/site.sqlite"
	sure "Put the site back to $day? What happened since is lost, files in Cosmo stay."
	rig "bash -s" <<<"$on_rig
swap $dir/new.sqlite /var/lib/peckhamr/db/site.sqlite peckhamr peckhamr http://127.0.0.1:3003/"
	;;
magic)
	dir=$(rig 'umask 077; mktemp -d /var/tmp/restore-XXXXXX')
	trap 'rig "rm -rf $dir"' EXIT
	scp -q "$copy/peckhamr/db/magic-service.sqlite" "root@rig:$dir/new.sqlite"
	say "The copy of $(date -r "$copy/peckhamr/db/magic-service.sqlite" '+%F %H:%M') against what's live:"
	rig "bash -s" <<<"$on_rig
compare $dir/new.sqlite /var/lib/magic/magic.sqlite"
	sure "Put Magic back to that?"
	rig "bash -s" <<<"$on_rig
swap $dir/new.sqlite /var/lib/magic/magic.sqlite magic magic http://127.0.0.1:8787/healthz"
	;;
everything)
	rig 'mountpoint -q /var/lib/peckhamr/files && mountpoint -q /srv/cosmo' || die "the hard disk isn't mounted on the rig"
	if [[ "${2:-}" == --dry-run ]]; then
		for d in peckhamr:/var/lib/peckhamr cosmo:/srv/cosmo; do
			say "${d#*:}: $(rsync -an --stats "$copy/${d%%:*}/" "root@rig:${d#*:}/" | awk -F': ' '/^Number of regular files transferred|^Total transferred file size/ { printf "%s ", $2 }')(files, size)"
		done
		exit
	fi
	# Older files over newer ones would be a loss, not a restore.
	[[ -z "$(rig 'find /srv/cosmo -mindepth 1 -maxdepth 1 -not -name ".*" -print -quit')" ]] || die "Cosmo's folder on the rig has files in it, and this is for a new disk. For less than that: scripts/restore.sh --help"
	sure "Copy $copy to the rig?"
	rig 'systemctl stop peckhamr peckhamr-public'
	rsync -a --info=progress2 "$copy/peckhamr/" root@rig:/var/lib/peckhamr/
	rsync -a --info=progress2 "$copy/cosmo/" root@rig:/srv/cosmo/
	rig 'chown -R peckhamr:peckhamr /var/lib/peckhamr /srv/cosmo; systemctl restart cosmo-folder; systemctl start peckhamr peckhamr-public'
	say "Done. The copied databases can be from the middle of a write: now run scripts/restore.sh site, and scripts/restore.sh magic."
	;;
-h | --help) sed -n '2,/^set /{/^#/s/^# \{0,1\}//p}' "$0" ;;
*) die "there's no '$1'. See scripts/restore.sh --help" ;;
esac
