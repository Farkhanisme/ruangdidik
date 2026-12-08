#!/usr/bin/env bash
# Kirim notifikasi ke ntfy. Dipakai backup.sh, healthcheck.sh, restore-drill.sh.
# Kalau NTFY_TOPIC kosong, fungsi ini diam (backup/healthcheck tetap jalan).
notify() {
  local title=$1 body=$2
  [ -n "${NTFY_TOPIC:-}" ] || return 0
  curl -fsS -m 10 -o /dev/null \
    -H "Title: $title" -H "Priority: ${3:-default}" -H "Tags: ${4:-warning}" \
    -d "$body" "https://ntfy.sh/$NTFY_TOPIC" || true
}
