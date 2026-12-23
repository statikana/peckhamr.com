#!/usr/bin/env bash
# Deploy the pushed master to the rig, where peckhamr.com runs (~/nixos/modules/rig/website.nix):
# pin the new commit in the NixOS config, then build and switch the rig. Database migrations
# run when the site starts (server/site/main.ts), so there's no separate migration step.
set -euo pipefail
cd "$(dirname "$0")/.."
git fetch -q origin
if [[ -n $(git status --porcelain --untracked-files=no) ]] || [[ $(git rev-parse HEAD) != $(git rev-parse origin/master) ]]; then
    echo "deploy: commit and push first (the rig builds what's on GitHub)" >&2
    exit 1
fi
cd "$HOME/nixos"
nix flake update peckhamr --refresh
./rebuild.sh rig
