#!/usr/bin/env sh
set -eu
cd /opt/airoconcept
git fetch --quiet origin main
target="$(git rev-parse origin/main)"
deployed="$(cat .deploy-commit 2>/dev/null || true)"
if [ "$deployed" = "$target" ]; then exit 0; fi
git pull --ff-only origin main
docker compose up -d --build
printf '%s\n' "$target" > .deploy-commit
