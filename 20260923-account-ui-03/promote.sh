#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

[[ $EUID == 0 ]] || { echo 'ROOT_REQUIRED'; exit 1; }

base=/data/projects/operations/releases/20260909-validation-03
listing=/data/projects/operations/releases/20260911-listing-01
auth=/data/projects/operations/releases/20260911-auth-01
tacos=/data/projects/operations/releases/20260914-tacos-01
shipping=/data/projects/operations/releases/20260914-shipping-01
repair=/data/projects/operations/releases/20260914-listing-repair-03
tax=/data/projects/operations/releases/20260916-tax-01
monitor=/data/projects/operations/releases/20260917-monitor-03
navigation=/data/projects/operations/releases/20260922-navigation-01
unified=/data/projects/operations/releases/20260922-unified-ui-01
nav_size=/data/projects/operations/releases/20260922-nav-size-fix-01
nav_box=/data/projects/operations/releases/20260922-nav-box-fix-01
nav_hover=/data/projects/operations/releases/20260922-nav-hover-fix-01
react_monitoring=/data/projects/operations/releases/20260922-react-monitoring-01
shipping_table_fit=/data/projects/operations/releases/20260922-shipping-table-fit-01
account_ui_01=/data/projects/operations/releases/20260923-account-ui-01
account_ui_02=/data/projects/operations/releases/20260923-account-ui-02
release=/data/projects/operations/releases/20260923-account-ui-03
old_image=local/operations-portal:20260923-account-ui-02
image=local/operations-portal:20260923-account-ui-03
candidate=operations-account-ui-candidate-20260923-03
export RELEASE_ID=20260909-validation-03

exec 9>/run/lock/operations-auth-install.lock
flock -n 9 || { echo 'DEPLOY_LOCK_BUSY'; exit 75; }
[[ -d "$release" ]] || { echo 'RELEASE_NOT_PREPARED'; exit 1; }
[[ ! -e "$release/deployed" ]] || { echo 'RELEASE_ALREADY_DEPLOYED'; exit 1; }
[[ $(docker inspect --format '{{.Config.Image}}' operations-validation-portal-1) == "$old_image" ]] || { echo 'PRODUCTION_IMAGE_CHANGED'; exit 1; }
[[ $(docker inspect --format '{{.Image}}' operations-validation-portal-1) == $(cat "$release/backup/old-image-id") ]] || { echo 'PRODUCTION_CHANGED_DURING_VALIDATION'; exit 1; }
[[ $(docker inspect --format '{{.Config.Image}}' "$candidate") == "$image" ]] || { echo 'CANDIDATE_IMAGE_MISMATCH'; exit 1; }
curl -fsS --max-time 4 http://127.0.0.1:3086/api/health | python3 -c 'import json,sys;x=json.load(sys.stdin);assert x.get("release")=="20260923-account-ui-03" and x.get("authentication")=="session"'

compose_base=(docker compose --project-directory "$base" -f "$base/compose.yaml" -f "$listing/portal.override.yaml" \
  -f "$auth/portal.override.yaml" -f "$tacos/portal.override.yaml" -f "$shipping/portal.override.yaml" -f "$repair/portal.override.yaml" \
  -f "$tax/portal.override.yaml" -f "$monitor/portal.override.yaml" -f "$navigation/portal.override.yaml" \
  -f "$unified/portal.override.yaml" -f "$nav_size/portal.override.yaml" -f "$nav_box/portal.override.yaml" \
  -f "$nav_hover/portal.override.yaml" -f "$react_monitoring/portal.override.yaml" \
  -f "$shipping_table_fit/portal.override.yaml" \
  -f "$account_ui_01/portal.override.yaml" \
  -f "$account_ui_02/portal.override.yaml")
old=("${compose_base[@]}" --project-name operations-validation)
new=("${compose_base[@]}" -f "$release/portal.override.yaml" --project-name operations-validation)
"${old[@]}" config --quiet
"${new[@]}" config --quiet

cutover=0
cleanup() {
  rc=$?
  trap - EXIT
  if (( rc != 0 && cutover == 1 )); then
    "${old[@]}" up -d --no-deps --no-build --pull never --force-recreate portal || true
    echo 'ACCOUNT_UI_PORTAL_ROLLBACK_ATTEMPTED'
  fi
  exit "$rc"
}
trap cleanup EXIT

docker stop --time 10 "$candidate" >/dev/null
cutover=1
"${new[@]}" up -d --no-deps --no-build --pull never --force-recreate portal
ready=0
for attempt in $(seq 1 60); do
  if curl --max-time 2 -fsS http://127.0.0.1:3080/api/health | python3 -c 'import json,sys;x=json.load(sys.stdin);assert x.get("release")=="20260923-account-ui-03" and x.get("authentication")=="session"' 2>/dev/null; then
    ready=1
    break
  fi
  sleep 2
done
[[ $ready == 1 ]] || { echo 'PRODUCTION_NOT_READY'; exit 1; }
for check in '/:303' '/monitor:303' '/advertising:303' '/shipping:303' '/tax:303' '/account:303' '/api/ops-monitor:401' '/login:200'; do
  [[ $(curl -s --max-time 5 -o /dev/null -w '%{http_code}' "http://127.0.0.1:8080${check%:*}") == "${check##*:}" ]]
done
touch "$release/deployed"
echo 'ACCOUNT_UI_DEPLOYED release=20260923-account-ui-03 data=unchanged business-js=unchanged'
trap - EXIT
