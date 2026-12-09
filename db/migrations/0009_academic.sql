-- 0009: inti akademik (docs/03 §4, docs/04 F.2).
-- `student_enrollments` sengaja menyusul bersama `students` (T3.3) karena
-- keduanya tidak bisa dipisah; lihat docs/05 T3.1.

create table academic_years (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  name text not null, -- 2026/2027
  starts_on date not null,
  ends_on date not null,
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, name),
  constraint ck_academic_year_dates check (starts_on < ends_on)
);
-- Hanya satu tahun ajaran aktif per sekolah (T3.2).
create unique index uq_academic_year_active on academic_years (school_id) where is_active;

create table terms (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  academic_year_id uuid not null references academic_years (id),
  name text not null, -- Ganjil / Genap
  starts_on date not null,
  ends_on date not null,
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, academic_year_id, name),
  constraint ck_term_dates check (starts_on < ends_on)
);
create index ix_terms_year on terms (school_id, academic_year_id);

create table classes (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  academic_year_id uuid not null references academic_years (id),
  grade_level int not null,
  name text not null, -- VII A
  homeroom_teacher_id uuid references users (id) on delete set null,
  capacity int,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, academic_year_id, name),
  constraint ck_class_grade_level check (grade_level between 1 and 12),
  constraint ck_class_capacity check (capacity is null or capacity > 0)
);
create index ix_classes_year on classes (school_id, academic_year_id);
create index ix_classes_homeroom on classes (school_id, homeroom_teacher_id);

create table subjects (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  code text not null,
  name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, code)
);

create table teaching_assignments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  teacher_user_id uuid not null references users (id) on delete cascade,
  subject_id uuid not null references subjects (id) on delete cascade,
  class_id uuid not null references classes (id) on delete cascade,
  academic_year_id uuid not null references academic_years (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (school_id, teacher_user_id, subject_id, class_id, academic_year_id)
);
create index ix_teaching_assignments_teacher on teaching_assignments (school_id, teacher_user_id);
create index ix_teaching_assignments_class on teaching_assignments (school_id, class_id);

create table calendar_days (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  day date not null,
  kind text not null,
  name text,
  created_at timestamptz not null default now(),
  unique (school_id, day),
  constraint ck_calendar_day_kind check (kind in ('school_day', 'holiday', 'event'))
);

create trigger trg_academic_years_updated_at before update on academic_years
  for each row execute function set_updated_at();
create trigger trg_terms_updated_at before update on terms
  for each row execute function set_updated_at();
create trigger trg_classes_updated_at before update on classes
  for each row execute function set_updated_at();
create trigger trg_subjects_updated_at before update on subjects
  for each row execute function set_updated_at();

alter table academic_years enable row level security;
alter table academic_years force row level security;
alter table terms enable row level security;
alter table terms force row level security;
alter table classes enable row level security;
alter table classes force row level security;
alter table subjects enable row level security;
alter table subjects force row level security;
alter table teaching_assignments enable row level security;
alter table teaching_assignments force row level security;
alter table calendar_days enable row level security;
alter table calendar_days force row level security;

create policy tenant_isolation on academic_years
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on terms
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on classes
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on subjects
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on teaching_assignments
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on calendar_days
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
