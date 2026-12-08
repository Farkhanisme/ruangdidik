#!/usr/bin/env bash
# Menyelaraskan role runtime app_rw dengan APP_RW_PASSWORD di .env.
# Aman dijalankan berulang, dan wajib setelah memulihkan dump / .env dari backup:
# pg_dump tidak menyertakan pg_authid, jadi role app_rw tidak ikut pulih.
set -euo pipefail
cd /data/project
. ./.env

[ -n "${APP_RW_PASSWORD:-}" ] || { echo "APP_RW_PASSWORD kosong di .env" >&2; exit 1; }
case "$APP_RW_PASSWORD" in *"'"*) echo "APP_RW_PASSWORD tidak boleh mengandung kutip tunggal" >&2; exit 1 ;; esac

# Password dikirim lewat stdin, bukan argumen psql, agar tidak muncul di daftar proses.
{
  cat <<'SQL'
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'app_rw') then
    create role app_rw login nosuperuser nocreatedb nocreaterole noreplication;
  end if;
end $$;
grant connect on database :"DBNAME" to app_rw;
grant usage on schema public to app_rw;
grant select, insert, update, delete on all tables in schema public to app_rw;
grant usage, select on all sequences in schema public to app_rw;
alter default privileges in schema public grant select, insert, update, delete on tables to app_rw;
alter default privileges in schema public grant usage, select on sequences to app_rw;

-- Audit log tetap append-only, termasuk setelah pemulihan dump.
do $$ begin
  if to_regclass('public.audit_logs') is not null then
    revoke update, delete on audit_logs from app_rw;
  end if;
end $$;
SQL
  printf "alter role app_rw with password '%s';\n" "$APP_RW_PASSWORD"
} | docker compose exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -v ON_ERROR_STOP=1 -v DBNAME="$POSTGRES_DB" -q

echo "app_rw: role + hak + password diselaraskan"
