#!/usr/bin/env bash
# Additive monitor upgrade; preserves the current tax, shipping and listing releases.
set -Eeuo pipefail
umask 077
[[ $EUID == 0 ]] || { echo 'ROOT_REQUIRED'; exit 1; }

source_dir="$(cd -- "$(dirname -- "$0")" && pwd -P)"
base=/data/projects/operations/releases/20260909-validation-03
listing=/data/projects/operations/releases/20260911-listing-01
auth=/data/projects/operations/releases/20260911-auth-01
shipping=/data/projects/operations/releases/20260914-shipping-01
repair=/data/projects/operations/releases/20260914-listing-repair-03
tax=/data/projects/operations/releases/20260916-tax-01
release=/data/projects/operations/releases/20260917-monitor-03
state=/data/projects/operations/state/ops-monitor
old_image=local/operations-portal:20260916-tax-01
image=local/operations-portal:20260917-monitor-03
candidate=operations-monitor-candidate-20260917-03
export RELEASE_ID=20260909-validation-03

exec 9>/run/lock/operations-auth-install.lock
flock -n 9 || { echo 'DEPLOY_LOCK_BUSY'; exit 75; }
[[ "$source_dir" == /data/projects/operations/incoming/monitor-upgrade-20260917-02 ]] || { echo 'UNEXPECTED_PACKAGE_PATH'; exit 1; }
[[ ! -e "$release" ]] || { echo 'RELEASE_EXISTS_INSPECT_BEFORE_RETRY'; exit 1; }
[[ -f "$tax/portal.override.yaml" && -f "$repair/portal.override.yaml" && -f "$state/status.json" ]] || { echo 'PRODUCTION_BASE_MISSING'; exit 1; }
[[ $(systemctl is-active operations-monitor-snapshot.timer) == active ]] || { echo 'MONITOR_TIMER_NOT_ACTIVE'; exit 1; }
[[ -z $(docker ps -aq --filter "name=^/$candidate$") ]] || { echo 'CANDIDATE_EXISTS'; exit 1; }
[[ -z $(ss -H -ltn 'sport = :3086') ]] || { echo 'CANDIDATE_PORT_BUSY'; exit 1; }
(cd "$source_dir" && sha256sum -c SHA256SUMS --status)
[[ $(docker inspect --format '{{.Config.Image}}' operations-validation-portal-1) == "$old_image" ]] || { echo 'PRODUCTION_IMAGE_CHANGED'; exit 1; }
curl -fsS --max-time 4 http://127.0.0.1:3080/api/health | python3 -c 'import json,sys;x=json.load(sys.stdin);assert x.get("release")=="20260916-tax-01" and x.get("authentication")=="session"'

mkdir -m 0700 "$release"
cp -a "$source_dir/." "$release/"
chown -R root:root "$release"
chmod -R go-w "$release"
(cd "$release" && sha256sum -c SHA256SUMS --status)
mkdir -m 0700 "$release/backup" "$release/candidate-auth"
cp -a /etc/systemd/system/operations-monitor-snapshot.service "$release/backup/monitor.service"
cp -a /etc/systemd/system/operations-monitor-snapshot.timer "$release/backup/monitor.timer"
cp -a "$state/status.json" "$release/backup/status.json"
docker image inspect "$old_image" --format '{{.Id}}' > "$release/backup/old-image-id"
python3 - "$release/candidate-auth/users.sqlite" <<'PY'
import sqlite3,sys
src=sqlite3.connect('file:/data/projects/operations/state/auth/users.sqlite?mode=ro',uri=True)
dst=sqlite3.connect(sys.argv[1]);src.backup(dst)
assert dst.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
dst.close();src.close()
PY
chown -R 10001:10001 "$release/candidate-auth"

compose_base=(docker compose --project-directory "$base" -f "$base/compose.yaml" -f "$listing/portal.override.yaml" \
  -f "$auth/portal.override.yaml" -f "$shipping/portal.override.yaml" -f "$repair/portal.override.yaml" \
  -f "$tax/portal.override.yaml")
old=("${compose_base[@]}" --project-name operations-validation)
new=("${compose_base[@]}" -f "$release/portal.override.yaml" --project-name operations-validation)
"${old[@]}" config --quiet
"${new[@]}" config --quiet
cutover=0
timer_changed=0
cleanup() {
  rc=$?; trap - EXIT
  docker stop --time 10 "$candidate" >/dev/null 2>&1 || true
  if (( rc != 0 && cutover == 1 )); then
    "${old[@]}" up -d --no-deps --no-build --pull never --force-recreate portal || true
    echo 'MONITOR_PORTAL_ROLLBACK_ATTEMPTED'
  fi
  if (( rc != 0 && timer_changed == 1 )); then
    cp -a "$release/backup/monitor.service" /etc/systemd/system/operations-monitor-snapshot.service
    cp -a "$release/backup/monitor.timer" /etc/systemd/system/operations-monitor-snapshot.timer
    systemctl daemon-reload
    systemctl enable --now operations-monitor-snapshot.timer >/dev/null 2>&1 || true
    echo 'MONITOR_TIMER_ROLLBACK_ATTEMPTED'
  fi
  exit "$rc"
}
trap cleanup EXIT

docker build --pull=false --build-arg "BASE_IMAGE=$old_image" -t "$image" -f "$release/layer/Dockerfile" "$release/layer"
docker run --rm --network none --read-only --user 10001:10001 --cap-drop ALL --security-opt no-new-privileges:true \
  --tmpfs /tmp:rw,nosuid,nodev,size=64m,uid=10001,gid=10001 "$image" node --test tests/ops-monitor.test.mjs
systemctl stop operations-monitor-snapshot.timer
systemctl stop operations-monitor-snapshot.service
timer_changed=1
python3 "$release/collect-status.py"
sleep 1
python3 "$release/collect-status.py"

docker run -d --rm --name "$candidate" --read-only --user 10001:10001 --cap-drop ALL \
  --security-opt no-new-privileges:true --memory 1g --cpus 2 --pids-limit 256 --publish 127.0.0.1:3086:3000 \
  --tmpfs /tmp:rw,nosuid,nodev,size=128m,uid=10001,gid=10001 \
  --tmpfs /home/app:rw,nosuid,nodev,size=32m,uid=10001,gid=10001 \
  --mount "type=bind,src=$release/candidate-auth,dst=/data/auth" \
  --mount "type=bind,src=$state,dst=/data/ops-monitor,readonly" \
  --mount type=bind,src=/data/projects/operations/state/content,dst=/data/content,readonly \
  --mount type=bind,src=/home/jack/mercado-shipping-monitor/public,dst=/data/shipping,readonly \
  --mount type=bind,src=/home/jack/mercado-tax-monitor/public,dst=/data/tax,readonly \
  --env CONTENT_DATA_DIR=/data/content --env OPS_SHIPPING_DATA_DIR=/data/shipping \
  --env OPS_TAX_DATA_DIR=/data/tax --env OPS_MONITOR_STATE_DIR=/data/ops-monitor \
  --env OPS_AUTH_ORIGINS=http://192.168.0.2:8080 --env OPS_WEB_RELEASE=20260917-monitor-03 "$image" >/dev/null
ready=0
for attempt in $(seq 1 60); do
  if curl --max-time 2 -fsS http://127.0.0.1:3086/api/health | python3 -c 'import json,sys;x=json.load(sys.stdin);assert x.get("release")=="20260917-monitor-03" and x.get("authentication")=="session"' 2>/dev/null; then ready=1; break; fi
  sleep 2
done
[[ $ready == 1 ]] || { echo 'CANDIDATE_NOT_READY'; exit 1; }
python3 "$release/collect-status.py"
docker run --rm --network host --read-only --user 10001:10001 --cap-drop ALL \
  --security-opt no-new-privileges:true \
  --mount "type=bind,src=$release/candidate-auth,dst=/candidate-auth" \
  --mount "type=bind,src=$release/verify-candidate.mjs,dst=/app/verify-candidate.mjs,readonly" \
  "$image" node /app/verify-candidate.mjs
docker stop --time 10 "$candidate" >/dev/null

install -m 0644 "$release/operations-monitor-snapshot.service" /etc/systemd/system/operations-monitor-snapshot.service
install -m 0644 "$release/operations-monitor-snapshot.timer" /etc/systemd/system/operations-monitor-snapshot.timer
systemctl daemon-reload
systemd-analyze verify /etc/systemd/system/operations-monitor-snapshot.service /etc/systemd/system/operations-monitor-snapshot.timer
systemctl enable --now operations-monitor-snapshot.timer
systemctl start operations-monitor-snapshot.service
[[ $(docker inspect --format '{{.Image}}' operations-validation-portal-1) == $(cat "$release/backup/old-image-id") ]] || { echo 'PRODUCTION_CHANGED_DURING_PREP'; exit 1; }
cutover=1
"${new[@]}" up -d --no-deps --no-build --pull never --force-recreate portal
ready=0
for attempt in $(seq 1 60); do
  if curl --max-time 2 -fsS http://127.0.0.1:3080/api/health | python3 -c 'import json,sys;x=json.load(sys.stdin);assert x.get("release")=="20260917-monitor-03" and x.get("authentication")=="session"' 2>/dev/null; then ready=1; break; fi
  sleep 2
done
[[ $ready == 1 ]] || { echo 'PRODUCTION_NOT_READY'; exit 1; }
for check in '/monitor:303' '/api/ops-monitor:401' '/tax:303' '/api/tax/status:401' '/shipping:303' '/listing:303' '/login:200'; do
  [[ $(curl -s --max-time 5 -o /dev/null -w '%{http_code}' "http://127.0.0.1:8080${check%:*}") == "${check##*:}" ]]
done
systemctl start operations-monitor-snapshot.service
systemctl is-active --quiet operations-monitor-snapshot.timer
python3 - "$state/status.json" <<'PY'
import json,sys
x=json.load(open(sys.argv[1]))
assert x['release']['active_release']=='20260917-monitor-03'
assert x['hardware']['memory'] and x['hardware']['disks']
assert isinstance(x['changes'],list)
PY
touch "$release/deployed"
echo 'MONITOR_UPGRADE_DEPLOYED release=20260917-monitor-03 hardware=host changes=30d layout=glance'
trap - EXIT
