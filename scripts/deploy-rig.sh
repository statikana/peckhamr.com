#!/usr/bin/env bash
# Deploy the pushed master to the rig, where peckhamr.com runs (~/nixos/modules/rig/website.nix):
# wait for CI on that commit to pass, pin it in the NixOS config, then build and switch the rig.
# Database migrations run when the site starts (server/site/main.ts), so there's no separate step.
#
# DEPLOY_SKIP_CI=1 skips the CI wait (e.g. GitHub Actions is down and the fix can't wait).
# DEPLOY_CHECK_ONLY=1 stops after the CI check (nothing is deployed).
set -euo pipefail
cd "$(dirname "$0")/.."
git fetch -q origin
if [[ -n $(git status --porcelain --untracked-files=no) ]] || [[ $(git rev-parse HEAD) != $(git rev-parse origin/master) ]]; then
    echo "deploy: commit and push first (the rig builds what's on GitHub)" >&2
    exit 1
fi

sha=$(git rev-parse HEAD)
if [[ "${DEPLOY_SKIP_CI:-}" == 1 ]]; then
    echo "deploy: DEPLOY_SKIP_CI=1, not waiting for CI on ${sha:0:7}" >&2
else
    command -v gh >/dev/null || { echo "deploy: needs the gh CLI to check CI (or DEPLOY_SKIP_CI=1)" >&2; exit 1; }
    echo "deploy: waiting for CI on ${sha:0:7}"
    start=$SECONDS
    while :; do
        # "<runs> <still running> <failed workflow names...>" for this commit's workflow runs
        read -r total running failed < <(gh run list --commit "$sha" --limit 20 --json status,conclusion,workflowName --jq '
            [length,
             (map(select(.status != "completed")) | length),
             (map(select(.status == "completed" and ((.conclusion | IN("success", "skipped", "neutral")) | not)))
                | map(.workflowName + ":" + .conclusion) | join(","))]
            | map(tostring) | join(" ")')
        if [[ "$total" == 0 ]]; then
            # GitHub can take a few seconds to register the push.
            if (( SECONDS - start > 120 )); then
                echo "deploy: no CI runs found for ${sha:0:7} after 2 minutes (DEPLOY_SKIP_CI=1 to deploy anyway)" >&2
                exit 1
            fi
        elif [[ -n "$failed" ]]; then
            echo "deploy: CI did not pass on ${sha:0:7}: ${failed//,/, }" >&2
            exit 1
        elif [[ "$running" == 0 ]]; then
            echo "deploy: CI passed ($total workflow(s), $((SECONDS - start))s)"
            break
        fi
        if (( SECONDS - start > 1500 )); then
            echo "deploy: CI still running after 25 minutes; giving up (DEPLOY_SKIP_CI=1 to deploy anyway)" >&2
            exit 1
        fi
        sleep 15
    done
fi

[[ "${DEPLOY_CHECK_ONLY:-}" == 1 ]] && { echo "deploy: DEPLOY_CHECK_ONLY=1, stopping here"; exit 0; }

cd "$HOME/nixos"
nix flake update peckhamr --refresh
./rebuild.sh rig
