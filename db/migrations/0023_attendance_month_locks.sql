-- 0023: kunci bulanan absensi per sekolah.

create table attendance_month_locks (
  school_id uuid not null references schools (id) on delete cascade,
  month date not null,
  locked_by uuid references users (id) on delete set null,
  locked_at timestamptz not null default now(),
  primary key (school_id, month),
  constraint ck_attendance_month_locks_month check (month = date_trunc('month', month)::date)
);

alter table attendance_month_locks enable row level security;
alter table attendance_month_locks force row level security;

create policy attendance_month_locks_tenant on attendance_month_locks
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
