#!/usr/bin/env bash
# SIMOS — T0.8 bootstrap server. Jalankan: sudo bash deploy/bootstrap.sh
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "jalankan dengan: sudo bash deploy/bootstrap.sh" >&2; exit 1; }
: "${SUDO_USER:?jalankan lewat sudo dari user biasa, bukan root langsung}"

echo "== 1/7 paket dasar =="
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y \
  docker.io docker-compose-v2 ufw unattended-upgrades smartmontools rclone curl ca-certificates

echo "== 2/7 sysctl =="
cat >/etc/sysctl.d/99-simos.conf <<'EOF'
vm.swappiness = 10
net.core.somaxconn = 1024
EOF
sysctl --system >/dev/null

echo "== 3/7 direktori =="
install -d -m 755 /var/lib/simos/pg /data/minio /data/backups/db /data/wal /etc/simos

echo "== 4/7 cloudflared =="
if ! command -v cloudflared >/dev/null; then
  curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
  echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' \
    >/etc/apt/sources.list.d/cloudflared.list
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y cloudflared
fi
id -u cloudflared >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin cloudflared

echo "== 5/7 docker =="
systemctl enable --now docker
usermod -aG docker "$SUDO_USER"

echo "== 6/7 layanan sistem =="
systemctl enable --now unattended-upgrades
systemctl enable --now smartd || echo "  ! smartd gagal start (cek: systemctl status smartd)"

echo "== 7/7 firewall =="
ufw default deny incoming
ufw default allow outgoing
ufw allow from 192.168.1.0/24 to any port 22 proto tcp comment 'ssh LAN'
ufw --force enable
ufw status verbose

echo
echo "SELESAI."
echo "PENTING: logout/login (atau 'newgrp docker') agar grup docker aktif."
echo "Berikutnya: cloudflared tunnel login"
