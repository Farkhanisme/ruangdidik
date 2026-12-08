#!/usr/bin/env bash
# Menyelaraskan password role runtime app_rw dengan APP_RW_PASSWORD di .env.
# Tanpa langkah ini, API (yang konek sebagai app_rw) gagal autentikasi.
set -euo pipefail
cd /data/project
. ./.env

[ -n "${APP_RW_PASSWORD:-}" ] || { echo "APP_RW_PASSWORD kosong di .env" >&2; exit 1; }
case "$APP_RW_PASSWORD" in *"'"*) echo "APP_RW_PASSWORD tidak boleh mengandung kutip tunggal" >&2; exit 1 ;; esac

# Password dikirim lewat stdin, bukan argumen psql, agar tidak muncul di daftar proses.
printf "alter role app_rw with password '%s';\n" "$APP_RW_PASSWORD" |
  docker compose exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -q

echo "app_rw: password diselaraskan"
