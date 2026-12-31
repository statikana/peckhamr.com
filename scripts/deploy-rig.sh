#!/usr/bin/env bash
# Watch the pushed master go live on the rig. It would by itself within a few minutes; this starts
# right away and shows what happens. The work is done there: ~/nixos/modules/rig/site/peckhamr_deploy.py.
#
# DEPLOY_SKIP_CI=1 doesn't wait for GitHub's tests (e.g. Actions is down and the fix can't wait).
# DEPLOY_APPROVE=1 goes ahead with a version the rig held: one that deletes or rewrites data, or
# changes the program that reads the rig's disks.
set -euo pipefail
cd "$(dirname "$0")/.."
git fetch -q origin
if [[ -n $(git status --porcelain --untracked-files=no) ]] || [[ $(git rev-parse HEAD) != $(git rev-parse origin/master) ]]; then
    echo "deploy: commit and push first (the rig builds what's on GitHub)" >&2
    exit 1
fi
args=("$(git rev-parse HEAD)")
[[ "${DEPLOY_SKIP_CI:-}" == 1 ]] && args+=(--skip-ci)
[[ "${DEPLOY_APPROVE:-}" == 1 ]] && args+=(--approve)
# On the rig itself, as `dev`: the same, without the two OKs above. Those are given from the laptop.
command -v dev-deploy >/dev/null && exec dev-deploy "${args[@]}"
exec ssh -o BatchMode=yes root@rig peckhamr-deploy now "${args[@]}"
