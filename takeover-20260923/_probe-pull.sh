#!/usr/bin/env bash
set -u
REL=/data/projects/operations/releases
BASE=$REL/20260909-validation-03

echo "STEP=01_tar_sources"
sudo -n tar czf /tmp/_wb_sources.tar.gz -C "$BASE" --exclude='__pycache__' sources || { echo "FAIL=tar_sources"; exit 1; }

echo "STEP=02_tar_layers"
cd "$REL" || exit 1
LAYERS=$(ls -d */layer 2>/dev/null)
META=$(ls */install.sh */promote.sh */SHA256SUMS */portal.override.yaml 2>/dev/null)
sudo -n tar czf /tmp/_wb_layers.tar.gz --ignore-failed-read $LAYERS $META || { echo "FAIL=tar_layers"; exit 1; }

echo "STEP=03_verify_hosts_unchanged"
curl -sS --max-time 5 http://127.0.0.1:3080/api/health
echo

echo "STEP=04_sizes_and_hashes"
ls -l /tmp/_wb_sources.tar.gz /tmp/_wb_layers.tar.gz
sha256sum /tmp/_wb_sources.tar.gz /tmp/_wb_layers.tar.gz

echo "STEP=05_tar_listing_counts"
echo -n "sources_entries="; tar tzf /tmp/_wb_sources.tar.gz | wc -l
echo -n "layers_entries="; tar tzf /tmp/_wb_layers.tar.gz | wc -l
echo "DONE"
