-- 0018: P2 absensi — perangkat, event mentah, rekap harian, koreksi, consent.
create type attendance_status as enum ('present', 'late', 'absent', 'excused', 'sick');
create type attendance_source as enum ('qr', 'face', 'manual', 'import', 'system');
create type device_mode as enum ('qr', 'face', 'hybrid');
create type device_status as enum ('active', 'inactive', 'retired');
create type attendance_result as enum ('accepted', 'duplicate', 'unknown', 'rejected');

create table attendance_devices (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  serial text not null unique,
  name text not null,
  location text,
  mode device_mode not null default 'qr',
  -- AES-GCM: HMAC tidak bisa karena server perlu mengirim secret asli ke perangkat baru.
  secret_ciphertext text not null,
  key_version int not null default 1 check (key_version > 0),
  firmware_version text,
  status device_status not null default 'active',
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ix_attendance_devices_school on attendance_devices (school_id, status);

create table attendance_settings (
  school_id uuid primary key references schools (id),
  check_in_open time not null default '06:00',
  late_after time not null default '07:15',
  absent_after time not null default '09:00',
  face_threshold numeric(4, 3) not null default 0.720
    check (face_threshold >= 0 and face_threshold <= 1),
  updated_at timestamptz not null default now()
);

create table attendance_events (
  id bigserial primary key,
  school_id uuid not null references schools (id),
  device_id uuid not null references attendance_devices (id),
  event_uuid uuid not null,
  student_id uuid references students (id),
  qr_token text,
  captured_at timestamptz not null,
  received_at timestamptz not null default now(),
  source attendance_source not null default 'qr',
  match_score numeric(4, 3),
  result attendance_result not null,
  raw jsonb,
  unique (school_id, device_id, event_uuid)
);
create index ix_attendance_events_school_time on attendance_events (school_id, received_at desc);
create index ix_attendance_events_student on attendance_events (student_id, captured_at desc);

create table attendance_daily (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  student_id uuid not null references students (id),
  attendance_date date not null,
  status attendance_status not null,
  check_in_at timestamptz,
  source attendance_source not null,
  device_id uuid references attendance_devices (id),
  note text,
  locked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, student_id, attendance_date)
);
create index ix_attendance_daily_school_date on attendance_daily (school_id, attendance_date, status);

create table attendance_corrections (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  attendance_daily_id uuid not null references attendance_daily (id),
  old_status attendance_status not null,
  new_status attendance_status not null,
  reason text not null,
  requested_by uuid not null references users (id),
  approved_by uuid references users (id),
  created_at timestamptz not null default now()
);
create index ix_attendance_corrections_daily on attendance_corrections (attendance_daily_id, created_at desc);

create table biometric_consents (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  student_id uuid not null references students (id),
  guardian_id uuid not null references guardians (id),
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  document_media_id uuid references media_files (id)
);
create index ix_biometric_consents_student on biometric_consents (student_id, granted_at desc);

create trigger trg_attendance_devices_updated_at before update on attendance_devices
  for each row execute function set_updated_at();
create trigger trg_attendance_daily_updated_at before update on attendance_daily
  for each row execute function set_updated_at();
create trigger trg_attendance_settings_updated_at before update on attendance_settings
  for each row execute function set_updated_at();

alter table attendance_devices enable row level security;
alter table attendance_devices force row level security;
alter table attendance_settings enable row level security;
alter table attendance_settings force row level security;
alter table attendance_events enable row level security;
alter table attendance_events force row level security;
alter table attendance_daily enable row level security;
alter table attendance_daily force row level security;
alter table attendance_corrections enable row level security;
alter table attendance_corrections force row level security;
alter table biometric_consents enable row level security;
alter table biometric_consents force row level security;

create policy attendance_devices_tenant on attendance_devices
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy attendance_settings_tenant on attendance_settings
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy attendance_events_tenant on attendance_events
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy attendance_daily_tenant on attendance_daily
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy attendance_corrections_tenant on attendance_corrections
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy biometric_consents_tenant on biometric_consents
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);


insert into permissions (code, module, description) values
  ('attendance.read', 'attendance', 'Melihat absensi harian dan rekap'),
  ('attendance.correct', 'attendance', 'Mengoreksi status absensi'),
  ('attendance.manage', 'attendance', 'Mengubah pengaturan absensi dan kalender'),
  ('device.manage', 'attendance', 'Mengelola perangkat absensi dan kunci')
on conflict (code) do nothing;

insert into role_permissions (role, permission_code) values
  ('school_admin', 'attendance.read'),
  ('school_admin', 'attendance.correct'),
  ('school_admin', 'attendance.manage'),
  ('school_admin', 'device.manage'),
  ('principal', 'attendance.read'),
  ('teacher_staff', 'attendance.read')
on conflict do nothing;
