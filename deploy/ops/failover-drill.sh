#!/usr/bin/env bash
# Drill failover (T7.9). Mode:
#   check            (default) verifikasi redundansi tanpa mengganggu layanan
#   tunnel --yes     hentikan kedua connector, ukur downtime, hidupkan lagi
#   isp|power        cetak langkah manual + tabel pencatatan
# Jalankan mode tunnel sebagai root: sudo bash deploy/ops/failover-drill.sh tunnel --yes
set -uo pipefail

URL=${SIMOS_URL:-https://ruangdidik.mtsmaariftieng.sch.id}
LOCAL=${SIMOS_LOCAL:-http://127.0.0.1:3000}
mode=${1:-check}
failures=0

ok() { printf 'OK   %s\n' "$*"; }
bad() { printf 'FAIL %s\n' "$*"; failures=$((failures + 1)); }
info() { printf 'INFO %s\n' "$*"; }

health() { curl -fsS -m 10 "$URL/health" 2>/dev/null | grep -q '"status":"ok"'; }

connectors() {
  local up=0
  for c in a b; do systemctl is-active --quiet "simos-tunnel@$c" && up=$((up + 1)); done
  echo "$up"
}

check_mode() {
  local up
  up=$(connectors)
  [ "$up" -eq 2 ] && ok "2 connector tunnel aktif" || bad "connector aktif: $up (target 2)"
  health && ok "health publik" || bad "health publik gagal"
  getent hosts "${URL#https://}" | head -1 > /dev/null && ok "DNS publik" || bad "DNS publik"
  if curl -fsS -m 5 "$LOCAL/metrics" > /dev/null 2>&1; then
    ok "metrik lokal (127.0.0.1:3000)"
  else
    bad "metrik lokal tidak terbaca"
  fi
  printf '\nHasil: %d gagal\n' "$failures"
  [ "$failures" -eq 0 ]
}

tunnel_mode() {
  [ "${2:-}" = '--yes' ] || {
    echo "Mode ini memutus akses publik. Jalankan: $0 tunnel --yes" >&2
    exit 2
  }
  [ "$(id -u)" -eq 0 ] || {
    echo "Butuh root untuk stop/start systemd: sudo bash $0 tunnel --yes" >&2
    exit 2
  }
  [ "$(connectors)" -eq 2 ] || {
    echo "Butuh 2 connector sebelum drill." >&2
    exit 1
  }

  trap 'systemctl start simos-tunnel@a simos-tunnel@b >/dev/null 2>&1 || true' EXIT
  local started stopped recovered down recovery
  started=$(date +%s)
  info "menghentikan kedua connector…"
  systemctl stop simos-tunnel@a simos-tunnel@b
  for _ in $(seq 1 30); do health || break; sleep 2; done
  if health; then
    bad "health masih ok setelah 60 dtk; drill dibatalkan"
    exit 1
  fi
  stopped=$(date +%s)
  down=$((stopped - started))
  info "layanan publik mati setelah ${down} dtk; menyalakan kembali…"
  systemctl start simos-tunnel@a simos-tunnel@b
  for _ in $(seq 1 90); do health && break; sleep 2; done
  if ! health; then
    bad "health belum pulih setelah 180 dtk"
    exit 1
  fi
  recovered=$(date +%s)
  recovery=$((recovered - stopped))
  ok "tunnel pulih dalam ${recovery} dtk (total gangguan ${down} dtk)"
  printf '\nCatat: mulai=%s mati=%s pulih=%s downtime=%ss recovery=%ss\n' \
    "$started" "$stopped" "$recovered" "$down" "$recovery"
}

manual_mode() {
  if [ "$mode" = 'isp' ]; then
    cat <<'TXT'
Latihan ISP (manual):
1. Siapkan tethering 4G + laptop pengawas; catat waktu mulai.
2. Cabut kabel WAN router utama (atau matikan ONT) selama 1 menit.
3. Pastikan /health publik gagal, lalu pindahkan pengawas ke tethering.
4. Sambungkan kembali; ukur waktu sampai /health 200 dan monitor kembali.
5. Catat: waktu putus, waktu pindah tethering, waktu pulih, siswa yang terdampak.
Jangan lakukan saat ujian berlangsung atau tanpa persetujuan operator.
TXT
  else
    cat <<'TXT'
Latihan listrik (manual):
1. Catat waktu; pastikan UPS menyala dan beban server + router terpasang.
2. Cabut listrik selama 30 detik (atau sampai indikator UPS kritis), lalu sambungkan.
3. Pastikan server tetap hidup; jika mati, catat waktu boot sampai /health 200.
4. Ulangi dengan genset bila tersedia; ukur waktu transfer switch.
5. Catat: waktu putus, waktu pulih, apakah ada data hilang (harus 0).
Jangan lakukan tanpa izin; risiko kerusakan disk jika UPS tidak memadai.
TXT
  fi
}

case "$mode" in
  check) check_mode ;;
  tunnel) tunnel_mode "$@" ;;
  isp | power) manual_mode ;;
  *)
    echo "Pemakaian: $0 [check|tunnel --yes|isp|power]" >&2
    exit 2
    ;;
esac
