-- 0011: siswa, wali, dan enrollment (docs/03 §4, T3.3).
-- photo_media_id ditunda sampai tabel media_files ada (M4); qr_token tetap
-- token acak opaque, bukan NISN.

create type enrollment_status as enum ('active', 'transferred', 'graduated', 'dropped');

create table students (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  user_id uuid not null unique references users (id),
  nisn text,
  nis text,
  full_name text not null,
  gender text,
  birth_date date,
  birth_place text,
  address text,
  qr_token text not null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, nisn),
  unique (school_id, qr_token),
  constraint ck_student_gender check (gender is null or gender in ('L', 'P')),
  constraint ck_student_status check (status in ('active', 'inactive', 'graduated'))
);
create index ix_students_school_name_trgm on students using gin (full_name gin_trgm_ops);
create index ix_students_school_status on students (school_id, status);

create table guardians (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  user_id uuid not null unique references users (id),
  full_name text not null,
  phone text,
  occupation text,
  address text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ix_guardians_school_name_trgm on guardians using gin (full_name gin_trgm_ops);

create table guardian_students (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  guardian_id uuid not null references guardians (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  relation text not null,
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  unique (guardian_id, student_id),
  constraint ck_guardian_relation check (relation in ('ayah', 'ibu', 'wali'))
);
create index ix_guardian_students_student on guardian_students (student_id);

create table student_enrollments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  student_id uuid not null references students (id),
  class_id uuid not null references classes (id),
  academic_year_id uuid not null references academic_years (id),
  status enrollment_status not null default 'active',
  enrolled_at date not null default current_date
);
-- Hanya satu enrollment aktif per siswa per tahun; riwayat pindah kelas tetap ada.
create unique index uq_enrollment_active
  on student_enrollments (student_id, academic_year_id) where status = 'active';
create index ix_enrollments_class on student_enrollments (school_id, class_id);

create trigger trg_students_updated_at before update on students
  for each row execute function set_updated_at();
create trigger trg_guardians_updated_at before update on guardians
  for each row execute function set_updated_at();

alter table students enable row level security;
alter table students force row level security;
alter table guardians enable row level security;
alter table guardians force row level security;
alter table guardian_students enable row level security;
alter table guardian_students force row level security;
alter table student_enrollments enable row level security;
alter table student_enrollments force row level security;

create policy tenant_isolation on students
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on guardians
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on guardian_students
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on student_enrollments
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
