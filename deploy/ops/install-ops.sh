#!/usr/bin/env bash
# Pasang timer backup/healthcheck/restore. Jalankan: sudo bash deploy/ops/install-ops.sh
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "jalankan dengan: sudo bash deploy/ops/install-ops.sh" >&2; exit 1; }

here=$(cd "$(dirname "$0")" && pwd)
env_file=/etc/simos/alert.env

install -d -m 755 /etc/simos

# Topik ntfy hanya dibuat sekali; jangan menimpa kalau sudah ada.
if [ ! -f "$env_file" ]; then
  topic="${NTFY_TOPIC:-simos-$(openssl rand -hex 8)}"
  printf 'NTFY_TOPIC=%s\n' "$topic" > "$env_file"
  chmod 600 "$env_file"
  echo "topik ntfy baru: $topic"
else
  topic=$(sed -n 's/^NTFY_TOPIC=//p' "$env_file")
  echo "topik ntfy yang ada: $topic"
fi

install -m 644 "$here"/systemd/simos-*.service "$here"/systemd/simos-*.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now simos-backup.timer simos-health.timer simos-restore.timer

echo
echo "== backup sekarang =="
bash "$here/backup.sh"
echo
echo "== uji restore =="
bash "$here/restore-drill.sh"
echo
echo "== healthcheck =="
bash "$here/healthcheck.sh" || echo "(healthcheck melaporkan masalah — lihat di atas)"

echo
systemctl list-timers --all --no-pager | grep simos || true
echo
echo "Berlangganan notifikasi: buka https://ntfy.sh/$topic di aplikasi ntfy (Android/iOS)."
