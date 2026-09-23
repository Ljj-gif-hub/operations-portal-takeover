#!/usr/bin/env bash
B=/data/projects/operations/releases/20260909-validation-03/sources
echo "===== BASELINE_UTC ====="
date -u +%Y-%m-%dT%H:%M:%SZ
echo "===== SERVER_UPTIME_SINCE ====="
uptime -s
echo "===== SOURCES_MANIFEST_BEGIN ====="
cd "$B" && find . -type f -not -path '*/__pycache__/*' -print0 | LC_ALL=C sort -z | xargs -0 sha256sum
echo "===== SOURCES_MANIFEST_END ====="
echo "===== CONTAINERS ====="
sudo -n docker ps --format '{{.Names}}|{{.Image}}|{{.Status}}'
echo "===== CONTAINER_DETAIL ====="
for c in operations-validation-portal-1 operations-validation-agents-1 mexico-profit-daily-profit-daily-1; do
  sudo -n docker inspect --format '{{.Name}}|ImageID={{.Image}}|Started={{.State.StartedAt}}|Restarts={{.RestartCount}}' "$c"
done
echo "===== PORTAL_HEALTH ====="
curl -sS --max-time 5 http://127.0.0.1:3080/api/health
echo
echo "===== END ====="
