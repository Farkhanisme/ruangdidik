#!/usr/bin/env bash
# Backup harian: pg_dump -Fc, verifikasi arsip, prune lokal 14 hari, salin ke R2 (retensi 30 hari).
set -euo pipefail

cd /data/project
. deploy/ops/notify.sh

dir=/data/backups/db
umask 077
mkdir -p "$dir"

stamp=$(date -u +%Y%m%d-%H%M%S)
file="$dir/simos-$stamp.dump"

cleanup() { rm -f "$file"; }
trap cleanup ERR

# Timer catch-up setelah boot bisa mendahului Postgres siap.
ready=0
for _ in $(seq 1 30); do
  if docker compose exec -T postgres sh -c 'pg_isready -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"' 2>/dev/null; then
    ready=1
    break
  fi
  sleep 2
done
[ "$ready" -eq 1 ] || { echo "postgres tidak siap setelah 60 detik"; exit 1; }

# Nama user/db diambil dari environment container, bukan dari host.
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$file"

# Arsip yang tidak bisa dibaca = backup gagal, jangan simpan.
docker compose exec -T postgres pg_restore -l "/backup/db/$(basename "$file")" > /dev/null
trap - ERR

size=$(du -h "$file" | cut -f1)
find "$dir" -name 'simos-*.dump' -mtime +14 -delete
# WAL arsip hanya berguna untuk PITR jangka pendek; tanpa prune, 16 MB/segmen menumpuk.
find /data/wal -name '0000*' -mtime +3 -delete

offsite="lokal saja"
if rclone listremotes 2>/dev/null | grep -qx 'r2:'; then
  # copy, bukan sync: sync akan menghapus dump di R2 saat prune lokal 14 hari berjalan.
  rclone copy "$dir" r2:simos-backup/db --quiet
  rclone delete --min-age 30d r2:simos-backup/db --quiet
  offsite="r2:simos-backup/db"
fi

echo "$(date -u +%FT%TZ) ok $file $size offsite=$offsite"
