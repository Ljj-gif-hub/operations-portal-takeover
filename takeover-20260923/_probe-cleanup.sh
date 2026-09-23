#!/usr/bin/env bash
echo "===== BEFORE CLEANUP ====="
ls -l /tmp/_wb_*.tar.gz /tmp/_wb_*.sh 2>/dev/null

sudo -n rm -f /tmp/_wb_sources.tar.gz /tmp/_wb_layers.tar.gz /tmp/_wb_incoming.tar.gz /tmp/_wb_imagesrc.tar.gz
sudo -n rm -f /tmp/_wb_base.sh /tmp/_wb_pull.sh /tmp/_wb_pull2.sh /tmp/_wb_probe.sh /tmp/_wb_probe2.sh /tmp/_wb_probe3.sh /tmp/_wb_probe4.sh /tmp/_wb_probe5.sh /tmp/_wb_probe6.sh /tmp/_wb_probe7.sh /tmp/_wb_probe8.sh

echo "===== AFTER CLEANUP (应为空) ====="
ls -l /tmp/_wb_*.tar.gz /tmp/_wb_*.sh 2>/dev/null || echo "已全部清理"

echo "===== FINAL SERVER STATE ====="
uptime -s
sudo -n docker ps --format '{{.Names}}|{{.Image}}|{{.Status}}'
curl -sS --max-time 5 http://127.0.0.1:3080/api/health
echo
echo "DONE"
