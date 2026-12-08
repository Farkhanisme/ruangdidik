#!/usr/bin/env bash
# Uji restore: pulihkan dump terbaru ke database scratch, bandingkan, lalu hapus.
set -euo pipefail

cd /data/project
. deploy/ops/notify.sh

scratch=simos_restore
newest=$(find /data/backups/db -name 'simos-*.dump' -printf '%f\n' 2>/dev/null | sort | tail -1)
[ -n "$newest" ] || { echo "tidak ada dump"; exit 1; }

in_pg() { docker compose exec -T postgres sh -c "$1"; }
drop_scratch() { in_pg "dropdb -U \"\$POSTGRES_USER\" --if-exists --force $scratch" > /dev/null 2>&1 || true; }

# Log per-run: file tetap di /tmp akan dimiliki root saat dijalankan systemd,
# dan run manual sebagai user lain langsung gagal menulis.
log=$(mktemp)
drop_scratch
trap 'drop_scratch; rm -f "$log"' EXIT

if ! { in_pg "createdb -U \"\$POSTGRES_USER\" $scratch" &&
  in_pg "pg_restore -U \"\$POSTGRES_USER\" -d $scratch /backup/db/$newest"; } > "$log" 2>&1; then
  notify "SIMOS restore GAGAL" "pg_restore gagal untuk $newest, lihat $log" urgent rotating_light
  echo "GAGAL: pg_restore gagal (lihat $log)"
  exit 1
fi

count_sql="select count(*) from information_schema.tables where table_schema='public'"
live=$(in_pg "psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -tAc \"$count_sql\"" | tr -d '[:space:]')
restored=$(in_pg "psql -U \"\$POSTGRES_USER\" -d $scratch -tAc \"$count_sql\"" | tr -d '[:space:]')

# shortcut: hanya jumlah tabel; tambah cek jumlah baris begitu ada tabel inti (siswa, jurnal, soal).
if [ "$live" != "$restored" ]; then
  notify "SIMOS restore GAGAL" "tabel live=$live restore=$restored dump=$newest" urgent rotating_light
  echo "GAGAL: live=$live restore=$restored (lihat /tmp/restore-drill.log)"
  exit 1
fi

echo "$(date -u +%FT%TZ) restore ok: $newest ($restored tabel)"
