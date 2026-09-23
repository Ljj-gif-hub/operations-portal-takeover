#!/usr/bin/env bash
set -u
INC=/data/projects/operations/incoming
IMG=local/operations-portal:20260922-shipping-table-fit-01

echo "STEP=01_tar_incoming_packages"
cd "$INC" || exit 1
IL=$(ls -d */layer 2>/dev/null)
IM=$(ls */install.sh */promote.sh */SHA256SUMS */portal.override.yaml 2>/dev/null)
sudo -n tar czf /tmp/_wb_incoming.tar.gz --ignore-failed-read $IL $IM
echo -n "incoming_tar_entries="; tar tzf /tmp/_wb_incoming.tar.gz | wc -l

echo "STEP=02_check_tar_in_image"
sudo -n docker run --rm --entrypoint sh "$IMG" -c 'command -v tar || echo NO_TAR'

echo "STEP=03_export_current_source_from_image"
sudo -n docker run --rm --network none -v /tmp:/out --entrypoint tar "$IMG" \
  czf /out/_wb_imagesrc.tar.gz -C /app \
  --exclude=./node_modules --exclude=./dist --exclude=./.next \
  --exclude=./.vinext --exclude=./.wrangler .
echo -n "imagesrc_tar_entries="; tar tzf /tmp/_wb_imagesrc.tar.gz | wc -l

echo "STEP=04_verify_hosts_unchanged"
curl -sS --max-time 5 http://127.0.0.1:3080/api/health
echo

echo "STEP=05_sizes_and_hashes"
ls -l /tmp/_wb_incoming.tar.gz /tmp/_wb_imagesrc.tar.gz
sha256sum /tmp/_wb_incoming.tar.gz /tmp/_wb_imagesrc.tar.gz
echo "DONE"
