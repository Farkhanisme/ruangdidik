#!/usr/bin/env bash
# Uji restore: pulihkan dump terbaru ke database scratch, bandingkan, lalu hapus.
set -euo pipefail

cd /data/project
. deploy/ops/notify.sh

scratch=simos_restore
newest=$(find /data/backups/db -name 'simos-*.dump' -printf '%f\n' 2>/dev/null | sort | tail -1)
[ -n "$newest" ] || { echo "tidak ada dump"; exit 1; }

# Timer catch-up setelah boot bisa mendahului Postgres siap.
for _ in $(seq 1 30); do
  docker compose exec -T postgres sh -c 'pg_isready -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"' 2>/dev/null && break
  sleep 2
done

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

if [ "$live" != "$restored" ]; then
  notify "SIMOS restore GAGAL" "tabel live=$live restore=$restored dump=$newest" urgent rotating_light
  echo "GAGAL: live=$live restore=$restored dump=$newest"
  exit 1
fi

# Tabel inti yang tidak berubah saat server menganggur. Tabel volatile
# (sessions/audit_logs/outbox_events) sengaja dilewati karena terus bertambah.
tables="schools users students student_enrollments classes academic_years subjects questions question_options exams exam_package_versions exam_participants exam_answers fund_components accounts fiscal_periods journal_entries journal_lines invoices payments internal_loans loan_installments"
table_count=$(echo $tables | wc -w | tr -d " ")
mismatch=""
for table in $tables; do
  sql="select count(*) from $table"
  live_rows=$(in_pg "psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -tAc \"$sql\"" | tr -d '[:space:]')
  restored_rows=$(in_pg "psql -U \"\$POSTGRES_USER\" -d $scratch -tAc \"$sql\"" | tr -d '[:space:]')
  [ "$live_rows" = "$restored_rows" ] || mismatch="$mismatch $table(live=$live_rows,restore=$restored_rows)"
done

if [ -n "$mismatch" ]; then
  notify "SIMOS restore GAGAL" "jumlah baris beda:$mismatch dump=$newest" urgent rotating_light
  echo "GAGAL: jumlah baris beda:$mismatch"
  exit 1
fi

echo "$(date -u +%FT%TZ) restore ok: $newest ($restored tabel, $table_count tabel inti cocok)"
