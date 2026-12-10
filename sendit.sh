#!/usr/bin/env bash
# Usage: ./sendit.sh "commit message"
set -euo pipefail

if [ $# -eq 0 ]; then
  echo "usage: $0 \"commit message\"" >&2
  exit 1
fi

# Regenerate types first so the result is included in the commit.
npx wrangler types
git add .
git commit -m "$*"
# build + remote D1 migrations + wrangler deploy
npm run deploy
