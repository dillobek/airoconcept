#!/usr/bin/env bash
set -euo pipefail
umask 022

exec 9>/run/lock/airoconcept-deploy.lock
flock -n 9 || exit 0

cd /opt/airoconcept
export PATH="/opt/aipixel-node/bin:$PATH"

git fetch --quiet origin main
old_commit=$(git rev-parse HEAD)
new_commit=$(git rev-parse origin/main)
[[ "$old_commit" != "$new_commit" ]] || exit 0

# Telegram bot o'rnatilgan bo'lsa, u ham yangi kod bilan qayta ishga tushadi
restart_bot() {
  if systemctl is-enabled --quiet airoconcept-bot.service 2>/dev/null; then
    systemctl restart airoconcept-bot.service || true
  fi
}

restore_previous() {
  echo "Airoconcept deployment failed; restoring $old_commit" >&2
  git reset --hard "$old_commit"
  npm ci --omit=dev --no-audit --no-fund
  systemctl restart airoconcept.service
  restart_bot
}
trap restore_previous ERR

git reset --hard "$new_commit"
npm ci --omit=dev --no-audit --no-fund
systemctl restart airoconcept.service

for attempt in 1 2 3 4 5 6 7 8 9 10; do
  if curl --fail --silent --max-time 2 http://127.0.0.1:4800/api/health >/dev/null; then
    trap - ERR
    restart_bot
    echo "Airoconcept deployed: $new_commit"
    exit 0
  fi
  sleep 1
done

echo "Airoconcept health check failed" >&2
false
