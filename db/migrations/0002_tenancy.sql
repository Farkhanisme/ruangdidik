-- 0002: tenant & identitas (docs/03-DATABASE.md §3, RLS §9).

create type school_status as enum ('active', 'suspended', 'archived');
create type user_status as enum ('active', 'inactive', 'locked');

create table schools (
  id uuid primary key default gen_random_uuid(),
  code citext not null unique,
  name text not null,
  level text not null,
  address text,
  phone text,
  email citext,
  logo_media_id uuid,
  timezone text not null default 'Asia/Jakarta',
  status school_status not null default 'active',
  plan text,
  subscription_start date,
  subscription_end date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ck_school_code check (code ~ '^[A-Za-z0-9]{3,8}$')
);

create table users (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references schools (id),
  username citext not null,
  password_hash text not null,
  must_change_password boolean not null default true,
  full_name text not null,
  phone text,
  email citext,
  status user_status not null default 'active',
  failed_attempts int not null default 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- unik per sekolah; platform_admin (school_id NULL) unik global
create unique index uq_users_school_username on users (school_id, username) where school_id is not null;
create unique index uq_users_platform_username on users (username) where school_id is null;
create index ix_users_school_status on users (school_id, status);

create function set_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger trg_schools_updated_at before update on schools
  for each row execute function set_updated_at();
create trigger trg_users_updated_at before update on users
  for each row execute function set_updated_at();

-- RLS: superuser tetap menembus, jadi aplikasi wajib memakai role app_rw (migrasi 0003).
alter table schools enable row level security;
alter table schools force row level security;
alter table users enable row level security;
alter table users force row level security;

create policy schools_tenant on schools
  using (id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (id = nullif(current_setting('app.school_id', true), '')::uuid);

create policy schools_platform on schools
  using (current_setting('app.role', true) = 'platform_admin')
  with check (current_setting('app.role', true) = 'platform_admin');

create policy users_tenant on users
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);

create policy users_platform on users
  using (school_id is null and current_setting('app.role', true) = 'platform_admin')
  with check (school_id is null and current_setting('app.role', true) = 'platform_admin');
