#!/usr/bin/env bash
# SIMOS — pasang connector tunnel + systemd unit. Jalankan: sudo bash deploy/install-tunnel.sh
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "jalankan dengan: sudo bash deploy/install-tunnel.sh" >&2; exit 1; }
: "${SUDO_USER:?jalankan lewat sudo dari user biasa}"

here=$(cd "$(dirname "$0")" && pwd)
uuid=68032d54-30bb-4df4-8e4c-17bcc72b2391
src="/home/$SUDO_USER/.cloudflared"

[ -f "$here/cloudflared/config.yml" ] || { echo "ERROR: $here/cloudflared/config.yml tidak ada" >&2; exit 1; }
[ -f "$src/$uuid.json" ] || { echo "ERROR: credential $src/$uuid.json tidak ada (buat tunnel dulu)" >&2; exit 1; }

install -d -m 750 /etc/cloudflared
install -m 600 "$src/$uuid.json" "/etc/cloudflared/$uuid.json"
install -m 644 "$here/cloudflared/config.yml" /etc/cloudflared/config.yml
install -m 644 "$here/simos-tunnel@.service" /etc/systemd/system/simos-tunnel@.service
chown -R cloudflared:cloudflared /etc/cloudflared

systemctl daemon-reload
systemctl enable --now simos-tunnel@a simos-tunnel@b

sleep 3
# 'tunnel info' butuh cert.pem di home pemiliknya — jalankan sebagai user pemilik tunnel
sudo -u "$SUDO_USER" cloudflared tunnel info simos || true
echo
systemctl --no-pager --lines=5 status simos-tunnel@a || true
