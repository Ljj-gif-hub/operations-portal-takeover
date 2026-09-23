#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

[[ $EUID == 0 ]] || { echo 'ROOT_REQUIRED'; exit 1; }

source_dir="$(cd -- "$(dirname -- "$0")" && pwd -P)"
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
candidate_port=3086
export RELEASE_ID=20260909-validation-03

exec 9>/run/lock/operations-auth-install.lock
flock -n 9 || { echo 'DEPLOY_LOCK_BUSY'; exit 75; }
[[ "$source_dir" == /data/projects/operations/incoming/20260923-account-ui-03 ]] || { echo 'UNEXPECTED_PACKAGE_PATH'; exit 1; }
[[ ! -e "$release" ]] || { echo 'RELEASE_EXISTS_INSPECT_BEFORE_RETRY'; exit 1; }
[[ $(docker inspect --format '{{.Config.Image}}' operations-validation-portal-1) == "$old_image" ]] || { echo 'PRODUCTION_IMAGE_CHANGED'; exit 1; }
[[ -z $(docker ps -aq --filter "name=^/$candidate$") ]] || { echo 'CANDIDATE_EXISTS'; exit 1; }
[[ -z $(ss -H -ltn "sport = :$candidate_port") ]] || { echo 'CANDIDATE_PORT_BUSY'; exit 1; }
(cd "$source_dir" && sha256sum -c SHA256SUMS --status)
curl -fsS --max-time 4 http://127.0.0.1:3080/api/health | python3 -c 'import json,sys;x=json.load(sys.stdin);assert x.get("release")=="20260923-account-ui-02" and x.get("authentication")=="session"'

mkdir -m 0700 "$release"
cp -a "$source_dir/." "$release/"
chown -R root:root "$release"
chmod -R go-w "$release"
(cd "$release" && sha256sum -c SHA256SUMS --status)
mkdir -m 0700 "$release/backup" "$release/candidate-auth"
docker image inspect "$old_image" --format '{{.Id}}' > "$release/backup/old-image-id"
docker inspect operations-validation-portal-1 > "$release/backup/portal-inspect.json"
python3 - "$release/candidate-auth/users.sqlite" <<'PY'
import sqlite3,sys
src=sqlite3.connect('file:/data/projects/operations/state/auth/users.sqlite?mode=ro',uri=True)
dst=sqlite3.connect(sys.argv[1])
src.backup(dst)
assert dst.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
dst.close();src.close()
PY
chown -R 10001:10001 "$release/candidate-auth"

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
  docker stop --time 10 "$candidate" >/dev/null 2>&1 || true
  if (( rc != 0 && cutover == 1 )); then
    "${old[@]}" up -d --no-deps --no-build --pull never --force-recreate portal || true
    echo 'ACCOUNT_UI_PORTAL_ROLLBACK_ATTEMPTED'
  fi
  exit "$rc"
}
trap cleanup EXIT

docker build --pull=false --build-arg "BASE_IMAGE=$old_image" -t "$image" -f "$release/layer/Dockerfile" "$release/layer"
docker run --rm --network none --read-only --user 10001:10001 --cap-drop ALL --security-opt no-new-privileges:true \
  --tmpfs /tmp:rw,nosuid,nodev,size=64m,uid=10001,gid=10001 "$image" node --test tests/unified-ui.test.mjs tests/react-monitoring.test.mjs tests/ops-monitor.test.mjs
[[ $(docker run --rm --entrypoint sha256sum "$image" /app/advertising/app.js | awk '{print $1}') == 348a8485852d70d74f79350e152e01fc60ddcb1173ba97baaa4ad36f00d97a8c ]]
[[ $(docker run --rm --entrypoint sha256sum "$image" /app/shipping/app.js | awk '{print $1}') == d317a08f34487f071779e35d2ec4825e613cf1a5d17811e1dae261e2bdf6d48a ]]
[[ $(docker run --rm --entrypoint sha256sum "$image" /app/tax/app.js | awk '{print $1}') == 39a5ecd211546cad8eea7148e7de80cada9ba785fd61531cfbf8e5f7dcfc54f1 ]]
[[ $(docker run --rm --entrypoint sha256sum "$image" /app/auth/store.mjs | awk '{print $1}') == 2f9d55cb79b7ccf93a114fda01901098e3daf42e841260ff0f601af51de1c305 ]]

docker run -d --rm --name "$candidate" --read-only --user 10001:10001 --cap-drop ALL \
  --security-opt no-new-privileges:true --memory 1g --cpus 2 --pids-limit 256 --publish "127.0.0.1:$candidate_port:3000" \
  --tmpfs /tmp:rw,nosuid,nodev,size=128m,uid=10001,gid=10001 \
  --tmpfs /home/app:rw,nosuid,nodev,size=32m,uid=10001,gid=10001 \
  --mount "type=bind,src=$release/candidate-auth,dst=/data/auth" \
  --mount type=bind,src=/data/projects/operations/state/content,dst=/data/content,readonly \
  --mount type=bind,src=/data/projects/operations/state/ops-monitor,dst=/data/ops-monitor,readonly \
  --mount type=bind,src=/home/jack/mercado-tacos-monitor/public,dst=/data/tacos,readonly \
  --mount type=bind,src=/home/jack/mercado-shipping-monitor/public,dst=/data/shipping,readonly \
  --mount type=bind,src=/home/jack/mercado-tax-monitor/public,dst=/data/tax,readonly \
  --env CONTENT_DATA_DIR=/data/content --env OPS_TACOS_DATA_DIR=/data/tacos --env OPS_SHIPPING_DATA_DIR=/data/shipping \
  --env OPS_TAX_DATA_DIR=/data/tax --env OPS_MONITOR_STATE_DIR=/data/ops-monitor \
  --env OPS_AUTH_ORIGINS=http://192.168.0.2:8080,http://127.0.0.1:3086 --env OPS_WEB_RELEASE=20260923-account-ui-03 "$image" >/dev/null

ready=0
for attempt in $(seq 1 60); do
  if curl --max-time 2 -fsS "http://127.0.0.1:$candidate_port/api/health" | python3 -c 'import json,sys;x=json.load(sys.stdin);assert x.get("release")=="20260923-account-ui-03" and x.get("authentication")=="session"' 2>/dev/null; then
    ready=1
    break
  fi
  sleep 2
done
[[ $ready == 1 ]] || { echo 'CANDIDATE_NOT_READY'; exit 1; }
[[ $(curl -s --max-time 5 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$candidate_port/login") == 200 ]]
if [[ ${CANDIDATE_ONLY:-0} == 1 ]]; then
  echo "ACCOUNT_UI_CANDIDATE_READY port=$candidate_port release=20260923-account-ui-03"
  trap - EXIT
  exit 0
fi
docker stop --time 10 "$candidate" >/dev/null

[[ $(docker inspect --format '{{.Image}}' operations-validation-portal-1) == $(cat "$release/backup/old-image-id") ]] || { echo 'PRODUCTION_CHANGED_DURING_PREP'; exit 1; }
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
