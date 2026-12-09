-- 0006: identitas & RBAC (docs/03 §3) + RLS §9.

create type app_role as enum (
  'platform_admin', 'school_admin', 'principal', 'teacher_staff', 'student', 'guardian'
);
create type assignment_effect as enum ('grant', 'deny');

-- Kolom tema & generator username dipakai onboarding sekolah (F.1/F.2).
alter table schools
  add column short_name text,
  add column username_prefix citext,
  add column brand_seed text,
  add constraint ck_school_username_prefix
    check (username_prefix is null or username_prefix ~ '^[a-z0-9]{2,16}$'),
  add constraint ck_school_brand_seed
    check (brand_seed is null or brand_seed ~ '^#[0-9A-Fa-f]{6}$');

create table user_roles (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references schools (id),
  user_id uuid not null references users (id) on delete cascade,
  role app_role not null,
  granted_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  -- platform_admin hanya untuk akun platform (school_id NULL), peran lain wajib ber-tenant.
  constraint ck_user_roles_scope check ((role = 'platform_admin') = (school_id is null))
);
create unique index uq_user_roles_tenant on user_roles (school_id, user_id, role)
  where school_id is not null;
create unique index uq_user_roles_platform on user_roles (user_id, role)
  where school_id is null;
create index ix_user_roles_user on user_roles (user_id);

create table sub_role_catalog (
  code text primary key,
  name text not null,
  applies_to app_role not null default 'teacher_staff'
);

create table user_sub_roles (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  user_id uuid not null references users (id) on delete cascade,
  sub_role_code text not null references sub_role_catalog (code),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (school_id, user_id, sub_role_code)
);

create table permissions (
  code text primary key, -- finance.expense.record
  module text not null,
  description text
);

create table role_permissions (
  role app_role not null,
  permission_code text not null references permissions (code),
  primary key (role, permission_code)
);

create table sub_role_permissions (
  sub_role_code text not null references sub_role_catalog (code),
  permission_code text not null references permissions (code),
  primary key (sub_role_code, permission_code)
);

create table assignments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  user_id uuid not null references users (id) on delete cascade,
  permission_code text not null references permissions (code),
  effect assignment_effect not null default 'grant',
  resource_type text not null, -- 'school' | 'fund_component' | 'class' | 'subject'
  resource_id uuid, -- NULL hanya untuk resource_type = 'school'
  valid_from timestamptz not null default now(),
  valid_to timestamptz,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint ck_assignment_resource check (
    (resource_type = 'school' and resource_id is null) or
    (resource_type <> 'school' and resource_id is not null)
  ),
  constraint ck_assignment_window check (valid_to is null or valid_to > valid_from)
);
create index ix_assignments_lookup
  on assignments (school_id, user_id, permission_code, resource_type, resource_id);

create table credential_sequences (
  school_id uuid not null references schools (id),
  role_key text not null, -- ADM/KEP/GRU/SIS/WAL
  last_value bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (school_id, role_key)
);

create table credential_issuances (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  user_id uuid not null references users (id),
  role app_role not null,
  username citext not null,
  issued_by uuid references users (id) on delete set null,
  issued_at timestamptz not null default now(),
  delivered_via text, -- 'ui_once' | 'csv'
  reset_required boolean not null default true,
  constraint ck_credential_delivery
    check (delivered_via is null or delivered_via in ('ui_once', 'csv'))
);
create index ix_credential_issuances_user on credential_issuances (school_id, user_id);

alter table user_roles enable row level security;
alter table user_roles force row level security;
alter table user_sub_roles enable row level security;
alter table user_sub_roles force row level security;
alter table assignments enable row level security;
alter table assignments force row level security;
alter table credential_sequences enable row level security;
alter table credential_sequences force row level security;
alter table credential_issuances enable row level security;
alter table credential_issuances force row level security;

create policy user_roles_tenant on user_roles
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy user_roles_platform on user_roles
  using (school_id is null and current_setting('app.role', true) = 'platform_admin')
  with check (school_id is null and current_setting('app.role', true) = 'platform_admin');

create policy tenant_isolation on user_sub_roles
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on assignments
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on credential_sequences
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on credential_issuances
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);

-- Katalog referensi global: boleh dibaca runtime, hanya ditulis lewat migrasi.
revoke insert, update, delete on permissions, role_permissions, sub_role_catalog,
  sub_role_permissions from app_rw;
