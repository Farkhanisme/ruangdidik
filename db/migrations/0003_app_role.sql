-- 0003: role runtime tanpa BYPASSRLS. Owner tabel tetap `simos` (dipakai migrasi).
-- Password app_rw tidak ditulis di sini; diisi dari .env oleh deploy/set-app-role.sh.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_rw') then
    create role app_rw login nosuperuser nocreatedb nocreaterole noreplication;
  end if;
end $$;

do $$
begin
  execute format('grant connect on database %I to app_rw', current_database());
end $$;

grant usage on schema public to app_rw;
grant select, insert, update, delete on all tables in schema public to app_rw;
grant usage, select on all sequences in schema public to app_rw;

-- Tabel/sequence yang dibuat migrasi berikutnya ikut otomatis.
alter default privileges for role simos in schema public
  grant select, insert, update, delete on tables to app_rw;
alter default privileges for role simos in schema public
  grant usage, select on sequences to app_rw;
