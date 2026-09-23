#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
[[ $EUID == 0 ]] || { echo 'Please run this installer with sudo.'; exit 1; }
SOURCE=$(cd -- "$(dirname -- "$0")" && pwd -P)
NEW=/data/projects/operations/releases/20260914-listing-repair-02
UNIT=operations-listing-repair-20260914-02
if [[ ${1:-} != --apply ]]; then
  (cd "$SOURCE" && sha256sum -c SHA256SUMS)
  [[ ! -e "$NEW" ]] || { echo 'Release already exists; inspect journal before retrying.'; exit 1; }
  install -d -m 0755 "$NEW"
  cp -a "$SOURCE/." "$NEW/"
  chown -R root:root "$NEW"
  chmod -R go-w "$NEW"
  systemd-run --unit="$UNIT" --property=Type=oneshot --property=TimeoutStartSec=30min /bin/bash "$NEW/install.sh" --apply
  exit 0
fi
exec 9>/run/lock/operations-auth-install.lock
flock -n 9 || exit 75
cd "$NEW"
sha256sum -c SHA256SUMS
CONTAINER=operations-validation-portal-1
OLD=$(docker inspect --format '{{.Image}}' "$CONTAINER")
[[ $OLD =~ ^sha256:[a-f0-9]{64}$ ]]
curl -fsS http://127.0.0.1:3080/api/health | python3 -c 'import json,sys; d=json.load(sys.stdin); assert d["release"]=="20260914-monitor-01" and d["authentication"]=="session"'
install -d -m 0700 backup
# Compose metadata is used to preserve every current mount and environment setting.
docker inspect "$CONTAINER" > backup/container.json
python3 - <<'PY'
import json,pathlib
r=pathlib.Path('.'); d=json.loads((r/'backup/container.json').read_text())[0]
labels=d['Config']['Labels']; files=labels['com.docker.compose.project.config_files'].split(',')
assert labels['com.docker.compose.project']=='operations-validation'
assert files and all(pathlib.Path(f).is_file() for f in files)
(r/'backup/compose-files.txt').write_text('\n'.join(files)+'\n')
(r/'backup/project-directory.txt').write_text(labels['com.docker.compose.project.working_dir'])
for i,f in enumerate(files): (r/f'backup/compose-{i}.yaml').write_bytes(pathlib.Path(f).read_bytes())
PY
PROJECT_DIR=$(cat backup/project-directory.txt)
compose=(docker compose --project-name operations-validation --project-directory "$PROJECT_DIR")
for file in "$NEW"/backup/compose-[0-9]*.yaml; do compose+=(-f "$file"); done
export RELEASE_ID=20260909-validation-03
printf 'services:\n  portal:\n    image: %s\n' "$OLD" > backup/rollback.yaml
printf '#!/usr/bin/env bash\nset -Eeuo pipefail\nexport RELEASE_ID=20260909-validation-03\n' > backup/rollback.sh
printf '%q ' "${compose[@]}" -f "$NEW/backup/rollback.yaml" >> backup/rollback.sh
printf 'up -d --no-deps --no-build --pull never --force-recreate portal\n' >> backup/rollback.sh
chmod 0700 backup/rollback.sh
"${compose[@]}" -f "$NEW/backup/rollback.yaml" config --quiet
IMAGE=local/operations-portal:20260914-listing-repair-02
cat > Dockerfile.repair <<DOCKER
FROM $OLD
USER root
COPY web/app/listing/page.tsx /app/app/listing/page.tsx
COPY web/app/listing/listing.module.css /app/app/listing/listing.module.css
COPY web/app/api/listing/preflight/route.ts /app/app/api/listing/preflight/route.ts
COPY web/lib/listing/validation.ts /app/lib/listing/validation.ts
COPY web/lib/listing/publication-readiness.ts /app/lib/listing/publication-readiness.ts
COPY web/lib/listing/publication-plan.ts /app/lib/listing/publication-plan.ts
COPY web/tests/ /app/tests/
COPY initialize-candidate.mjs /app/initialize-candidate.mjs
RUN sed -i "s@./web/auth/store.mjs@./auth/store.mjs@" /app/initialize-candidate.mjs
RUN node node_modules/vinext/dist/cli.js build
USER 10001:10001
DOCKER
# Immutable existing image supplies the exact production dependencies and unaffected source.
docker build --pull=false -f Dockerfile.repair -t "$IMAGE" .
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  --tmpfs /tmp:rw,nosuid,nodev,size=128m,uid=10001,gid=10001 "$IMAGE" \
  node --test tests/preflight-isolation.test.mjs tests/validation.test.mjs tests/publication-plan.test.mjs tests/publication-route.test.mjs tests/platform-preflight.test.mjs tests/auth.test.mjs
CANDIDATE=operations-listing-repair-candidate
cutover=0
cleanup() {
  rc=$?; trap - EXIT
  docker stop --time 10 "$CANDIDATE" >/dev/null 2>&1 || true
  if [[ $rc != 0 && $cutover == 1 ]]; then bash "$NEW/backup/rollback.sh"; fi
  exit "$rc"
}
trap cleanup EXIT
[[ -z $(docker ps -aq --filter name="^/$CANDIDATE$") ]]
install -d -m 0700 -o 10001 -g 10001 candidate-auth
docker run --rm --network none --read-only --user 10001:10001 --cap-drop ALL --security-opt no-new-privileges:true \
  --mount "type=bind,src=$NEW/candidate-auth,dst=/candidate-auth" \
  --env CANDIDATE_AUTH_DB=/candidate-auth/users.sqlite "$IMAGE" node /app/initialize-candidate.mjs
docker run -d --rm --name "$CANDIDATE" --read-only --user 10001:10001 --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 1g --cpus 2 --pids-limit 256 -p 127.0.0.1:3083:3000 \
  --tmpfs /tmp:rw,nosuid,nodev,size=128m,uid=10001,gid=10001 --tmpfs /home/app:rw,nosuid,nodev,size=32m,uid=10001,gid=10001 \
  --mount "type=bind,src=$NEW/candidate-auth,dst=/data/auth" \
  --env OPS_WEB_RELEASE=20260914-listing-repair-02 --env OPS_AUTH_ORIGINS=http://192.168.0.2:8080 "$IMAGE" >/dev/null
ready() {
  for ((i=0;i<60;i++)); do
    if curl -fsS --max-time 2 "http://127.0.0.1:$1/api/health" | python3 -c 'import json,sys; d=json.load(sys.stdin); assert d["authentication"]=="session" and d["release"]=="20260914-listing-repair-02"' 2>/dev/null; then return 0; fi
    sleep 2
  done
  return 1
}
ready 3083
[[ $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3083/api/listing/connections) == 401 ]]
docker stop --time 10 "$CANDIDATE" >/dev/null
[[ $(docker inspect --format '{{.Image}}' "$CONTAINER") == "$OLD" ]]
printf 'services:\n  portal:\n    image: %s\n    environment:\n      OPS_WEB_RELEASE: 20260914-listing-repair-02\n' "$IMAGE" > portal.override.yaml
"${compose[@]}" -f "$NEW/portal.override.yaml" config --quiet
cutover=1
"${compose[@]}" -f "$NEW/portal.override.yaml" up -d --no-deps --no-build --pull never --force-recreate portal
ready 3080
[[ $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/api/listing/connections) == 401 ]]
[[ $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/login) == 200 ]]
touch deployed
echo 'LISTING_REPAIR_DEPLOYED; live per-store credential checks and matching product approval still required.'
