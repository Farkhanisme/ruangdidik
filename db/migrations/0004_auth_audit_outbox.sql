-- 0004: sesi, audit, outbox (docs/03-DATABASE.md §3) + RLS.

create table sessions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references schools (id), -- NULL untuk platform_admin
  user_id uuid not null references users (id) on delete cascade,
  refresh_token_hash text not null,
  device_id text,
  ip inet,
  user_agent text,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index uq_sessions_refresh on sessions (refresh_token_hash) where revoked_at is null;
create index ix_sessions_user on sessions (user_id);
create index ix_sessions_expiry on sessions (expires_at) where revoked_at is null;

create table audit_logs (
  id bigserial primary key,
  school_id uuid,
  -- Jejak audit tidak boleh hilang saat user dihapus.
  actor_user_id uuid references users (id) on delete set null,
  action text not null, -- 'user.password_reset'
  entity_type text not null,
  entity_id text,
  before jsonb,
  after jsonb,
  ip inet,
  user_agent text,
  created_at timestamptz not null default now()
);
create index ix_audit_school_time on audit_logs (school_id, created_at desc);
create index ix_audit_entity on audit_logs (entity_type, entity_id);

create table outbox_events (
  id bigserial primary key,
  school_id uuid,
  type text not null,
  payload jsonb not null,
  status text not null default 'pending', -- pending|sent|failed
  attempts int not null default 0,
  available_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint ck_outbox_status check (status in ('pending', 'sent', 'failed'))
);
create index ix_outbox_pending on outbox_events (status, available_at) where status = 'pending';

alter table sessions enable row level security;
alter table sessions force row level security;
alter table audit_logs enable row level security;
alter table audit_logs force row level security;
alter table outbox_events enable row level security;
alter table outbox_events force row level security;

create policy sessions_tenant on sessions
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy sessions_platform on sessions
  using (school_id is null and current_setting('app.role', true) = 'platform_admin')
  with check (school_id is null and current_setting('app.role', true) = 'platform_admin');

create policy audit_logs_tenant on audit_logs
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy audit_logs_platform on audit_logs
  using (school_id is null and current_setting('app.role', true) = 'platform_admin')
  with check (school_id is null and current_setting('app.role', true) = 'platform_admin');

create policy outbox_events_tenant on outbox_events
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy outbox_events_platform on outbox_events
  using (school_id is null and current_setting('app.role', true) = 'platform_admin')
  with check (school_id is null and current_setting('app.role', true) = 'platform_admin');

-- Audit log bersifat append-only untuk role runtime: jejak tidak boleh ditimpa.
revoke update, delete on audit_logs from app_rw;
