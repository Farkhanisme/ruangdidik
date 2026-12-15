#!/usr/bin/env bash
# Pemeriksaan 15 menit: container, disk, SMART, tunnel, endpoint publik, backup, WAL.
# Keluar dengan status 1 bila ada kegagalan, agar `systemctl --failed` ikut menandai.
set -uo pipefail

cd /data/project
. deploy/ops/notify.sh

fail=()
warn=()

psql_q() {
  docker compose exec -T postgres sh -c "psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -tAc \"$1\"" 2>/dev/null | tr -d '[:space:]'
}

# 1. Container harus jalan dan sehat.
for svc in postgres redis api caddy; do
  id=$(docker compose ps -q "$svc" 2>/dev/null)
  if [ -z "$id" ]; then
    fail+=("$svc tidak berjalan")
    continue
  fi
  health=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id")
  case "$health" in
    healthy | none) ;;
    *) fail+=("$svc status: $health") ;;
  esac
done

# 2. Disk 85% dan 92%.
for mnt in / /data; do
  pct=$(df --output=pcent "$mnt" 2>/dev/null | tail -1 | tr -dc '0-9')
  [ -n "$pct" ] || continue
  if [ "$pct" -ge 92 ]; then fail+=("disk $mnt ${pct}%"); elif [ "$pct" -ge 85 ]; then warn+=("disk $mnt ${pct}%"); fi
done

# 3. SMART HDD (satu-satunya salinan media).
if command -v smartctl > /dev/null; then
  smartctl -H /dev/sdb 2>/dev/null | grep -q 'PASSED' || fail+=("SMART /dev/sdb bukan PASSED")
fi

# 4. Tunnel: 2 connector adalah target, 1 masih layak, 0 mati.
up=0
for c in a b; do systemctl is-active --quiet "simos-tunnel@$c" && up=$((up + 1)); done
if [ "$up" -eq 0 ]; then fail+=("tunnel mati (0 connector)"); elif [ "$up" -eq 1 ]; then warn+=("tunnel 1 connector"); fi

# 5. Endpoint publik.
if ! curl -fsS -m 15 https://ruangdidik.mtsmaariftieng.sch.id/health 2>/dev/null | grep -q '"status":"ok"'; then
  fail+=("health publik bukan ok")
fi

# 6. Backup terakhir < 26 jam.
newest=$(find /data/backups/db -name 'simos-*.dump' -printf '%T@\n' 2>/dev/null | sort -rn | head -1 | cut -d. -f1)
if [ -z "$newest" ]; then
  fail+=("belum ada backup")
elif [ $(( $(date +%s) - newest )) -gt 93600 ]; then
  fail+=("backup terakhir > 26 jam")
fi

# 7. WAL: archive gagal atau pg_wal membengkak (tanda archive_command macet).
arch_fail=$(psql_q "select failed_count from pg_stat_archiver")
[ "${arch_fail:-0}" -gt 0 ] && warn+=("arsip WAL gagal: $arch_fail")
wal_bytes=$(psql_q "select coalesce(sum(size),0) from pg_ls_waldir()")
[ -n "$wal_bytes" ] && [ "$wal_bytes" -gt 2147483648 ] && fail+=("pg_wal $(numfmt --to=iec "$wal_bytes")")

# 8. Arsip WAL di /data/wal harus dipangkas backup.sh; kalau membengkak, prune gagal.
archive_kb=$(du -sk /data/wal 2>/dev/null | cut -f1)
[ -n "$archive_kb" ] && [ "$archive_kb" -gt 5242880 ] && warn+=("/data/wal $(numfmt --to=iec $((archive_kb * 1024)))")

# 9. Backup terakhir benar-benar sampai ke R2, dan unit-nya tidak gagal.
systemctl is-failed --quiet simos-backup.service && fail+=("simos-backup.service gagal terakhir kali")
if rclone listremotes 2>/dev/null | grep -qx 'r2:'; then
  offsite=$(rclone lsf r2:simos-backup/db --max-age 26h 2>/dev/null | wc -l)
  [ "${offsite:-0}" -gt 0 ] || fail+=("R2 tidak punya dump < 26 jam")
fi

# 10. Metrik proses API (loopback): error 5xx dan latensi 5 menit terakhir.
api_metrics=$(curl -fsS -m 10 http://127.0.0.1:3000/metrics 2>/dev/null || true)
if [ -n "$api_metrics" ]; then
  stats=$(printf '%s' "$api_metrics" | python3 -c 'import json,sys; w=json.load(sys.stdin)["window"]; print(w["requests"], w["errors5xx"], int(w["p95Ms"]))' 2>/dev/null || true)
  read -r m_req m_err m_p95 <<< "$stats"
  m_req=${m_req:-0}
  m_err=${m_err:-0}
  m_p95=${m_p95:-0}
  if [ "$m_req" -ge 50 ] && [ "$m_err" -gt 0 ] && [ $((m_err * 100 / m_req)) -ge 2 ]; then
    fail+=("error 5xx $((m_err * 100 / m_req))% ($m_err/$m_req)")
  fi
  [ "$m_p95" -ge 2000 ] && warn+=("latensi p95 ${m_p95}ms")
fi

# 11. Outbox menumpuk: worker belum ada, jadi antrean panjang = ada efek samping tertunda.
pending=$(psql_q "select count(*) from outbox_events where status = 'pending'")
oldest=$(psql_q "select coalesce(extract(epoch from now() - min(created_at))::bigint, 0) from outbox_events where status = 'pending'")
if [ -n "$pending" ] && [ "$pending" -gt 1000 ]; then fail+=("outbox pending $pending"); fi
if [ -n "$oldest" ] && [ "$oldest" -gt 1800 ]; then
  fail+=("outbox tertua ${oldest}s")
elif [ -n "$oldest" ] && [ "$oldest" -gt 600 ]; then
  warn+=("outbox tertua ${oldest}s")
fi

# Notifikasi yang sama tidak diulang tiap 15 menit; kirim ulang tiap 6 jam.
state_file=${SIMOS_HEALTH_STATE:-/run/simos-health-alert}
if [ ${#fail[@]} -gt 0 ] || [ ${#warn[@]} -gt 0 ]; then
  body=$(printf '%s\n' "${fail[@]:-}" "${warn[@]:-}" | grep -v '^$')
  title="SIMOS: ${#fail[@]} gagal, ${#warn[@]} peringatan"
  now=$(date +%s)
  hash=$(printf '%s\n%s' "$title" "$body" | sha256sum | cut -d' ' -f1)
  send=1
  if [ -r "$state_file" ]; then
    read -r last_at last_hash < "$state_file" || true
    if [ "${last_hash:-}" = "$hash" ] && [ $((now - ${last_at:-0})) -lt 21600 ]; then
      send=0
    fi
  fi
  if [ "$send" -eq 1 ]; then
    [ ${#fail[@]} -gt 0 ] && notify "$title" "$body" urgent rotating_light || notify "$title" "$body" default warning
    printf '%s %s\n' "$now" "$hash" > "$state_file" 2>/dev/null || true
  fi
  printf 'GAGAL:\n%s\nPERINGATAN:\n%s\n' "$(printf '%s\n' "${fail[@]:-}")" "$(printf '%s\n' "${warn[@]:-}")"
else
  rm -f "$state_file" 2>/dev/null || true
fi

[ ${#fail[@]} -eq 0 ] || exit 1
echo "$(date -u +%FT%TZ) ok (${#warn[@]} peringatan)"
