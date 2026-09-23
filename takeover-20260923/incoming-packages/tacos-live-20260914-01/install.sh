#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
SOURCE="$(cd -- "$(dirname -- "$0")" && pwd -P)"
[[ $EUID == 0 ]] || { echo 'Run with sudo on Ubuntu; no passwords are stored by this installer'; exit 1; }
if [[ ${1:-} != --apply ]]; then
 (cd "$SOURCE" && sha256sum -c SHA256SUMS)
 systemd-run --no-block --unit="operations-tacos-install-$(date +%Y%m%d%H%M%S)" --property=Type=oneshot --property=RequiresMountsFor=/data /bin/bash "$SOURCE/install.sh" --apply
 echo 'TACOS_INSTALL_STARTED';exit 0
fi
exec 9>/run/lock/operations-auth-install.lock
flock -n 9 || exit 75
(cd "$SOURCE" && sha256sum -c SHA256SUMS)
NEW=/data/projects/operations/releases/20260914-tacos-01
HOME_JOB=/home/jack/mercado-tacos-monitor
(cd "$HOME_JOB/current" && sha256sum -c "$SOURCE/WORKER_SHA256SUMS")
IMAGE=local/operations-portal:20260914-tacos-01
CANDIDATE=operations-tacos-candidate-01
RESTORE=operations-tacos-restore-01
[[ ! -e "$NEW/deployed" ]] || { echo 'Already deployed; inspect before changing'; exit 1; }
curl -fsS http://127.0.0.1:3080/api/health | python3 -c 'import sys,json;d=json.load(sys.stdin);assert d["release"]=="20260914-shipping-01" and d["authentication"]=="session"'
[[ -z $(ss -H -ltn 'sport = :3083') && -z $(ss -H -ltn 'sport = :3084') ]] || exit 1
[[ ! -e /etc/systemd/system/meli-tacos-daily.timer ]] || { echo 'Existing scheduler: reconcile before reinstall'; exit 1; }
python3 - "$SOURCE/web.tar.gz" <<'PY'
import sys,tarfile,pathlib
with tarfile.open(sys.argv[1]) as t:
 for e in t.getmembers():
  p=pathlib.PurePosixPath(e.name)
  assert not p.is_absolute() and '..' not in p.parts and (e.isfile() or e.isdir()) and not any(x.startswith('.env') for x in p.parts)
PY
if [[ ! -e "$NEW" ]]; then
install -d -m 0755 "$NEW/web"
install -d -m 0700 "$NEW/backup"
tar -xzf "$SOURCE/web.tar.gz" -C "$NEW/web"
chmod -R a+rX,go-w "$NEW/web"
OLD_IMAGE=$(docker inspect --format '{{.Image}}' operations-validation-portal-1)
docker inspect operations-validation-portal-1 > "$NEW/backup/container.json"
python3 - "$NEW" "$OLD_IMAGE" <<'PY'
import json,pathlib,sys,shutil,sqlite3
n=pathlib.Path(sys.argv[1]);labels=json.loads((n/'backup/container.json').read_text())[0]['Config']['Labels']
files=labels['com.docker.compose.project.config_files'].split(',')
assert files and all(x.startswith('/data/projects/operations/') for x in files)
copies=[]
for i,f in enumerate(files):
 p=n/'backup'/('compose-'+str(i)+'.yaml');shutil.copyfile(f,p);copies.append(str(p))
(n/'backup/files.json').write_text(json.dumps({'originals':files,'copies':copies,'directory':labels['com.docker.compose.project.working_dir']}))
(n/'backup/image.yaml').write_text('services:\n  portal:\n    image: '+sys.argv[2]+'\n')
s=sqlite3.connect('file:/data/projects/operations/state/auth/users.sqlite?mode=ro',uri=True);d=sqlite3.connect(n/'backup/users.sqlite');s.backup(d);assert d.execute('PRAGMA integrity_check').fetchone()[0]=='ok';d.close();s.close()
PY
else
 [[ -f "$NEW/backup/files.json" && -f "$NEW/backup/container.json" && -f "$NEW/backup/users.sqlite" ]] || { echo 'Incomplete backup; manual inspection required'; exit 1; }
 OLD_IMAGE=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))[0]["Image"])' "$NEW/backup/container.json")
 [[ $(docker inspect --format '{{.Image}}' operations-validation-portal-1) == "$OLD_IMAGE" ]] || { echo 'Production image changed; stop resume'; exit 1; }
fi
export RELEASE_ID=20260909-validation-03
mapfile -t original < <(python3 - "$NEW" <<'PY'
import json,sys;print('\n'.join(json.load(open(sys.argv[1]+'/backup/files.json'))['originals']))
PY
)
mapfile -t copied < <(python3 - "$NEW" <<'PY'
import json,sys;print('\n'.join(json.load(open(sys.argv[1]+'/backup/files.json'))['copies']))
PY
)
BASE=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["directory"])' "$NEW/backup/files.json")
old=(docker compose --project-directory "$BASE" --project-name operations-validation)
for f in "${copied[@]}"; do old+=(-f "$f"); done
old+=(-f "$NEW/backup/image.yaml")
new=(docker compose --project-directory "$BASE" --project-name operations-validation)
for f in "${original[@]}";do new+=(-f "$f");done
cat > "$NEW/portal.override.yaml" <<'YAML'
services:
  portal:
    image: local/operations-portal:20260914-tacos-01
    environment:
      OPS_WEB_RELEASE: 20260914-tacos-01
      OPS_TACOS_DATA_DIR: /data/tacos
    volumes:
      - type: bind
        source: /home/jack/mercado-tacos-monitor/public
        target: /data/tacos
        read_only: true
        bind: {create_host_path: false}
YAML
new+=(-f "$NEW/portal.override.yaml")
"${old[@]}" config --quiet;"${new[@]}" config --quiet
cutover=0
cleanup(){
 rc=$?;trap - EXIT
 docker stop --time 10 "$CANDIDATE" "$RESTORE" >/dev/null 2>&1 || true
 if [[ $rc != 0 && $cutover == 1 ]];then
  systemctl disable --now meli-tacos-daily.timer >/dev/null 2>&1 || true
  "${old[@]}" up -d --no-deps --no-build --pull never --force-recreate portal
  for i in $(seq 1 60);do if curl -fsS http://127.0.0.1:3080/api/health | python3 -c 'import json,sys;assert json.load(sys.stdin)["release"]=="20260914-shipping-01"' 2>/dev/null;then echo 'TACOS_ROLLBACK_VERIFIED';exit "$rc";fi;sleep 2;done
  echo 'TACOS_ROLLBACK_NEEDS_ATTENTION'
 fi
 exit "$rc"
}
trap cleanup EXIT
docker build --pull=false -t "$IMAGE" -f "$NEW/web/Dockerfile.auth" "$NEW/web"
docker run --rm --network none --read-only --user 10001:10001 --cap-drop ALL --security-opt no-new-privileges:true --tmpfs /tmp:rw,nosuid,nodev,size=64m,uid=10001,gid=10001 --mount "type=bind,src=$NEW/web/tests,dst=/app/tests,readonly" "$IMAGE" node --test tests/auth.test.mjs tests/shipping-gateway.test.mjs tests/advertising-gateway.test.mjs
install -d -m 0700 -o 10001 -g 10001 "$NEW/candidate-auth"
cp "$NEW/backup/users.sqlite" "$NEW/candidate-auth/users.sqlite";chown 10001:10001 "$NEW/candidate-auth/users.sqlite"
# Only sanitized read-only snapshots become visible to the portal.
chgrp -R 10001 "$HOME_JOB/public"
find "$HOME_JOB/public" -type d -exec chmod 2750 {} +
find "$HOME_JOB/public" -type f -exec chmod 0640 {} +
candidate_args=(--read-only --user 10001:10001 --cap-drop ALL --security-opt no-new-privileges:true --memory 1g --cpus 2 --pids-limit 256 --tmpfs /tmp:rw,nosuid,nodev,size=128m,uid=10001,gid=10001 --tmpfs /home/app:rw,nosuid,nodev,size=32m,uid=10001,gid=10001 --mount "type=bind,src=$NEW/candidate-auth,dst=/data/auth" --env OPS_AUTH_ORIGINS=http://192.168.0.2:8080)
docker run -d --rm --name "$RESTORE" "${candidate_args[@]}" --publish 127.0.0.1:3084:3000 --env OPS_WEB_RELEASE=20260914-shipping-01 "$OLD_IMAGE" >/dev/null
ready=0;for i in $(seq 1 60);do if curl -fsS http://127.0.0.1:3084/api/health | python3 -c 'import json,sys;assert json.load(sys.stdin)["authentication"]=="session"' 2>/dev/null;then ready=1;break;fi;sleep 2;done;[[ $ready == 1 ]] || exit 1
[[ $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3084/api/advertising/index) == 401 ]] || exit 1
docker stop --time 10 "$RESTORE" >/dev/null;echo 'PREVIOUS_IMAGE_RESTORE_VERIFIED'
docker run -d --rm --name "$CANDIDATE" "${candidate_args[@]}" --publish 127.0.0.1:3083:3000 --mount "type=bind,src=$HOME_JOB/public,dst=/data/tacos,readonly" --mount type=bind,src=/home/jack/mercado-shipping-monitor/public,dst=/data/shipping,readonly --mount type=bind,src=/data/projects/operations/state/content,dst=/data/content,readonly --env CONTENT_DATA_DIR=/data/content --env OPS_SHIPPING_DATA_DIR=/data/shipping --env OPS_TACOS_DATA_DIR=/data/tacos --env OPS_WEB_RELEASE=20260914-tacos-01 "$IMAGE" >/dev/null
ready=0;for i in $(seq 1 60);do if curl -fsS http://127.0.0.1:3083/api/health >/dev/null;then ready=1;break;fi;sleep 2;done;[[ $ready == 1 ]] || exit 1
docker run --rm --network host --read-only --user 10001:10001 --cap-drop ALL --security-opt no-new-privileges:true --mount "type=bind,src=$NEW/candidate-auth,dst=/candidate-auth" --mount "type=bind,src=$SOURCE/candidate-verify.mjs,dst=/app/candidate-verify.mjs,readonly" "$IMAGE" node /app/candidate-verify.mjs
docker stop --time 10 "$CANDIDATE" >/dev/null
[[ $(docker inspect --format '{{.Image}}' operations-validation-portal-1) == "$OLD_IMAGE" ]] || { echo 'Production changed during preparation';exit 1; }
cutover=1
"${new[@]}" up -d --no-deps --no-build --pull never --force-recreate portal
ready=0;for i in $(seq 1 60);do if curl -fsS http://127.0.0.1:3080/api/health | python3 -c 'import json,sys;assert json.load(sys.stdin)["release"]=="20260914-tacos-01"' 2>/dev/null;then ready=1;break;fi;sleep 2;done;[[ $ready == 1 ]] || exit 1
for check in '/:303' '/shipping:303' '/advertising:303' '/api/advertising/index:401' '/api/shipping/status:401' '/login:200';do [[ $(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8080${check%:*}") == "${check##*:}" ]] || exit 1;done
install -m 0644 "$SOURCE/meli-tacos-daily.service" /etc/systemd/system/
install -m 0644 "$SOURCE/meli-tacos-daily.timer" /etc/systemd/system/
systemctl daemon-reload
systemd-analyze verify /etc/systemd/system/meli-tacos-daily.service /etc/systemd/system/meli-tacos-daily.timer
systemctl enable --now meli-tacos-daily.timer
systemctl is-active --quiet meli-tacos-daily.timer
systemctl list-timers meli-tacos-daily.timer --no-pager
touch "$NEW/deployed"
echo 'TACOS_DEPLOYED schedule=09:30_Asia/Shanghai retention=3_calendar_months'
