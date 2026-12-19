-- 0021: RBAC hybrid — katalog global (platform) + sub-role kustom per sekolah.

alter table sub_role_catalog rename to legacy_sub_role_catalog;
alter table sub_role_permissions rename to legacy_sub_role_permissions;

create table sub_roles (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references schools (id) on delete cascade,
  code text not null,
  name text not null,
  applies_to app_role not null default 'teacher_staff',
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ck_sub_roles_code check (code ~ '^[a-z][a-z0-9_]{1,49}$'),
  constraint ck_sub_roles_name check (length(btrim(name)) between 1 and 100),
  constraint ck_sub_roles_not_platform check (applies_to <> 'platform_admin')
);

create unique index uq_sub_roles_global_code
  on sub_roles (code) where school_id is null;
create unique index uq_sub_roles_tenant_code
  on sub_roles (school_id, code) where school_id is not null;
create index ix_sub_roles_school on sub_roles (school_id);

create trigger trg_sub_roles_updated_at before update on sub_roles
  for each row execute function set_updated_at();

-- Bawa katalog global lama beserta assignment yang sudah berjalan.
insert into sub_roles (school_id, code, name, applies_to)
select null, code, name, applies_to
  from legacy_sub_role_catalog;

alter table user_sub_roles add column sub_role_id uuid;
update user_sub_roles usr
   set sub_role_id = sr.id
  from sub_roles sr
 where sr.school_id is null and sr.code = usr.sub_role_code;

alter table user_sub_roles alter column sub_role_id set not null;
alter table user_sub_roles drop constraint user_sub_roles_school_id_user_id_sub_role_code_key;
alter table user_sub_roles drop constraint user_sub_roles_sub_role_code_fkey;
alter table user_sub_roles drop column sub_role_code;
alter table user_sub_roles add constraint uq_user_sub_roles
  unique (school_id, user_id, sub_role_id);
alter table user_sub_roles add constraint fk_user_sub_roles_sub_role
  foreign key (sub_role_id) references sub_roles (id) on delete restrict;

create table sub_role_permissions (
  sub_role_id uuid not null references sub_roles (id) on delete cascade,
  permission_code text not null references permissions (code),
  primary key (sub_role_id, permission_code)
);

insert into sub_role_permissions (sub_role_id, permission_code)
select sr.id, legacy.permission_code
  from legacy_sub_role_permissions legacy
  join sub_roles sr on sr.school_id is null and sr.code = legacy.sub_role_code;

drop table legacy_sub_role_permissions;
drop table legacy_sub_role_catalog;

alter table sub_roles enable row level security;
alter table sub_roles force row level security;
alter table sub_role_permissions enable row level security;
alter table sub_role_permissions force row level security;

create policy sub_roles_read on sub_roles
  for select
  using (
    school_id is null
    or school_id = nullif(current_setting('app.school_id', true), '')::uuid
  );
create policy sub_roles_tenant_write on sub_roles
  for all
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy sub_roles_platform_write on sub_roles
  for all
  using (school_id is null and current_setting('app.role', true) = 'platform_admin')
  with check (school_id is null and current_setting('app.role', true) = 'platform_admin');

create policy sub_role_permissions_read on sub_role_permissions
  for select
  using (
    exists (
      select 1 from sub_roles sr
      where sr.id = sub_role_id
        and (
          sr.school_id is null
          or sr.school_id = nullif(current_setting('app.school_id', true), '')::uuid
        )
    )
  );
create policy sub_role_permissions_tenant_write on sub_role_permissions
  for all
  using (
    exists (
      select 1 from sub_roles sr
      where sr.id = sub_role_id
        and sr.school_id = nullif(current_setting('app.school_id', true), '')::uuid
    )
  )
  with check (
    exists (
      select 1 from sub_roles sr
      where sr.id = sub_role_id
        and sr.school_id = nullif(current_setting('app.school_id', true), '')::uuid
    )
  );
create policy sub_role_permissions_platform_write on sub_role_permissions
  for all
  using (
    current_setting('app.role', true) = 'platform_admin'
    and exists (
      select 1 from sub_roles sr
      where sr.id = sub_role_id and sr.school_id is null
    )
  )
  with check (
    current_setting('app.role', true) = 'platform_admin'
    and exists (
      select 1 from sub_roles sr
      where sr.id = sub_role_id and sr.school_id is null
    )
  );
