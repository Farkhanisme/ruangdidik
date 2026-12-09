# 03 — Desain Skema PostgreSQL

## 1. Konvensi

- PostgreSQL 16. Ekstensi: `pgcrypto` (uuid), `citext` (username/kode), `pg_trgm` (pencarian nama), `vector` (embedding, fase P2).
- Semua tabel: `id uuid primary key default gen_random_uuid()`, `created_at timestamptz not null default now()`, `updated_at timestamptz not null default now()`.
- Semua tabel domain: `school_id uuid not null references schools(id)`.
- Uang: `numeric(18,2)`, **tidak pernah** `float`. Mata uang tunggal IDR (kolom `currency` disiapkan).
- Tanggal bisnis: `date`; waktu: `timestamptz` disimpan UTC, ditampilkan `Asia/Jakarta`.
- Enum memakai tipe PostgreSQL agar validasi di DB. Penamaan: `snake_case` tunggal (`exam_status`).
- Nama constraint eksplisit: `uq_…`, `fk_…`, `ck_…`, `ix_…`.
- Migrasi maju saja: `0001_init.sql`, `0002_…`. Tidak ada edit migrasi lama.
- RLS diterapkan ke **semua** tabel ber-`school_id` (lihat §9).
- Tabel besar (`attendance_events`, `audit_logs`, `journal_lines`) disiapkan untuk partisi bulanan saat data > 10 juta baris (belum di awal).

## 2. Enum

```sql
create type school_status      as enum ('active','suspended','archived');
create type user_status        as enum ('active','inactive','locked');
create type app_role           as enum ('platform_admin','school_admin','principal','teacher_staff','student','guardian');
create type assignment_effect  as enum ('grant','deny');
create type enrollment_status  as enum ('active','transferred','graduated','dropped');
create type question_status    as enum ('draft','review','approved','archived');
create type exam_status        as enum ('draft','published','closed','archived');
create type release_policy     as enum ('immediate','after_window','manual');
create type participant_status as enum ('invited','started','submitted','expired','void');
create type submit_reason      as enum ('manual','timeout','forced');
create type event_type         as enum ('app_background','app_foreground','screen_off','screenshot_attempt','clock_tamper','duplicate_session','network_lost','network_restored','device_changed');
create type attendance_status  as enum ('present','late','absent','excused','sick');
create type attendance_source  as enum ('qr','face','manual','import','system');
create type device_mode        as enum ('qr','face','hybrid');
create type device_status      as enum ('active','inactive','retired');
create type event_result       as enum ('accepted','duplicate','unknown','rejected');
create type account_type       as enum ('asset','liability','equity','revenue','expense');
create type journal_status     as enum ('posted','void');
create type invoice_status     as enum ('open','partial','paid','void','overdue');
create type payment_method     as enum ('cash','transfer','other');
create type expense_status     as enum ('draft','submitted','approved','rejected','paid','void');
create type loan_status        as enum ('proposed','active','paid','void');
create type period_status      as enum ('open','closed');
```

## 3. F0 — Platform, Tenant, Identitas

```sql
create table schools (
  id uuid primary key default gen_random_uuid(),
  code citext not null unique,               -- MTSWSB
  name text not null,
  short_name text,                           -- kartu kredensial, sidebar
  username_prefix citext,                    -- dipakai generator username, mis. smpn1
  brand_seed text,                           -- #RRGGBB; token aksi diturunkan server
  level text not null,                       -- MTs / MA / SMP
  address text, phone text, email citext,
  logo_media_id uuid,
  timezone text not null default 'Asia/Jakarta',
  status school_status not null default 'active',
  plan text, subscription_start date, subscription_end date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ck_school_code check (code ~ '^[A-Za-z0-9]{3,8}$'),
  constraint ck_school_brand_seed check (brand_seed is null or brand_seed ~ '^#[0-9A-Fa-f]{6}$')
);

create table users (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references schools(id),      -- NULL hanya untuk platform_admin
  username citext not null,
  password_hash text not null,
  must_change_password boolean not null default true,
  full_name text not null,
  phone text, email citext,
  status user_status not null default 'active',
  failed_attempts int not null default 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- unik per sekolah; platform admin unik global (school_id NULL)
create unique index uq_users_school_username on users (school_id, username) where school_id is not null;
create unique index uq_users_platform_username on users (username) where school_id is null;
create index ix_users_school_status on users (school_id, status);

create table user_roles (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references schools(id),
  user_id uuid not null references users(id) on delete cascade,
  role app_role not null,
  granted_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (user_id, role)
);

create table sub_role_catalog (
  code text primary key,          -- kepala_tu, asisten_tu, bendahara, ...
  name text not null,
  applies_to app_role not null default 'teacher_staff'
);

create table user_sub_roles (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  user_id uuid not null references users(id) on delete cascade,
  sub_role_code text not null references sub_role_catalog(code),
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (user_id, sub_role_code)
);

create table permissions (
  code text primary key,          -- finance.expense.record
  module text not null,
  description text
);
create table role_permissions (
  role app_role not null,
  permission_code text not null references permissions(code),
  primary key (role, permission_code)
);
create table sub_role_permissions (
  sub_role_code text not null references sub_role_catalog(code),
  permission_code text not null references permissions(code),
  primary key (sub_role_code, permission_code)
);

-- penugasan/izin yang dapat dikonfigurasi per resource
create table assignments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  user_id uuid not null references users(id) on delete cascade,
  permission_code text not null references permissions(code),
  effect assignment_effect not null default 'grant',
  resource_type text not null,    -- 'school' | 'fund_component' | 'class' | 'subject'
  resource_id uuid,               -- null untuk 'school'
  valid_from timestamptz not null default now(),
  valid_to timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  constraint ck_assignment_resource check (
    (resource_type = 'school' and resource_id is null) or
    (resource_type <> 'school' and resource_id is not null)
  )
);
create index ix_assignments_lookup on assignments (school_id, user_id, permission_code, resource_type, resource_id);

create table credential_sequences (
  school_id uuid not null references schools(id),
  role_key text not null,          -- ADM/KEP/GRU/SIS/WAL
  last_value bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (school_id, role_key)
);

create table credential_issuances (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  user_id uuid not null references users(id),
  role app_role not null,
  username citext not null,
  issued_by uuid references users(id),
  issued_at timestamptz not null default now(),
  delivered_via text,              -- 'ui_once' | 'csv'
  reset_required boolean not null default true
);

create table sessions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references schools(id),   -- NULL untuk platform_admin
  user_id uuid not null references users(id) on delete cascade,
  refresh_token_hash text not null,
  device_id text, ip inet, user_agent text,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index uq_sessions_refresh on sessions (refresh_token_hash) where revoked_at is null;

create table idempotency_keys (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  key text not null,
  endpoint text not null,
  request_hash text not null,
  response_code int,
  response_body jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours',
  unique (school_id, key, endpoint)
);
create index ix_idempotency_cleanup on idempotency_keys (expires_at);

create table media_files (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references schools(id),   -- null = media platform
  storage_key text not null, mime text not null, size_bytes bigint not null,
  sha256 text not null,
  uploaded_by uuid references users(id),
  created_at timestamptz not null default now()
);

create table audit_logs (
  id bigserial primary key,
  school_id uuid,
  actor_user_id uuid,
  action text not null,             -- 'user.password_reset'
  entity_type text not null, entity_id text,
  before jsonb, after jsonb,
  ip inet, user_agent text,
  created_at timestamptz not null default now()
);
create index ix_audit_school_time on audit_logs (school_id, created_at desc);
create index ix_audit_entity on audit_logs (entity_type, entity_id);

create table outbox_events (
  id bigserial primary key,
  school_id uuid,
  type text not null,
  payload jsonb not null,
  status text not null default 'pending',  -- pending|sent|failed
  attempts int not null default 0,
  available_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index ix_outbox_pending on outbox_events (status, available_at) where status = 'pending';
```

## 4. F3 — Inti Akademik & Pendaftaran

```sql
create table academic_years (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  name text not null,                    -- 2026/2027
  starts_on date not null, ends_on date not null,
  is_active boolean not null default false,
  unique (school_id, name)
);
create unique index uq_academic_year_active on academic_years (school_id) where is_active;

create table terms (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  academic_year_id uuid not null references academic_years(id),
  name text not null,                    -- Ganjil / Genap
  starts_on date not null, ends_on date not null,
  is_active boolean not null default false,
  unique (academic_year_id, name)
);

create table classes (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  academic_year_id uuid not null references academic_years(id),
  grade_level int not null,              -- 7,8,9
  name text not null,                    -- VII A
  homeroom_teacher_id uuid references users(id),
  capacity int,
  unique (school_id, academic_year_id, name)
);

create table subjects (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  code text not null, name text not null, is_active boolean not null default true,
  unique (school_id, code)
);

create table students (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  user_id uuid not null unique references users(id),
  nisn text, nis text,
  full_name text not null,
  gender text check (gender in ('L','P')),
  birth_date date, birth_place text, address text,
  photo_media_id uuid references media_files(id),
  qr_token text not null,               -- token opaque acak, bukan NISN
  status text not null default 'active', -- active|inactive|graduated
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, nisn),
  unique (school_id, qr_token)
);
create index ix_students_school_name_trgm on students using gin (full_name gin_trgm_ops);

create table guardians (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  user_id uuid not null unique references users(id),
  full_name text not null, phone text, occupation text, address text,
  created_at timestamptz not null default now()
);

create table guardian_students (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  guardian_id uuid not null references guardians(id) on delete cascade,
  student_id uuid not null references students(id) on delete cascade,
  relation text not null,                -- ayah|ibu|wali
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  unique (guardian_id, student_id)
);
create index ix_guardian_students_student on guardian_students (student_id);

create table student_enrollments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  student_id uuid not null references students(id),
  class_id uuid not null references classes(id),
  academic_year_id uuid not null references academic_years(id),
  status enrollment_status not null default 'active',
  enrolled_at date not null default current_date
);
-- unik hanya untuk enrollment aktif; riwayat pindah kelas tetap tersimpan
create unique index uq_enrollment_active
  on student_enrollments (student_id, academic_year_id)
  where status = 'active';

create table teaching_assignments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  teacher_user_id uuid not null references users(id),
  subject_id uuid not null references subjects(id),
  class_id uuid not null references classes(id),
  academic_year_id uuid not null references academic_years(id),
  unique (teacher_user_id, subject_id, class_id, academic_year_id)
);

create table calendar_days (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  day date not null,
  kind text not null check (kind in ('school_day','holiday','event')),
  name text,
  unique (school_id, day)
);
```

## 5. P1 — Ujian

```sql
create table question_groups (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  subject_id uuid not null references subjects(id),
  title text,
  stimulus_text text, stimulus_media_id uuid references media_files(id),
  direction text not null default 'ltr' check (direction in ('ltr','rtl')),
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);

create table questions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  subject_id uuid not null references subjects(id),
  group_id uuid references question_groups(id) on delete set null,
  code text,
  stem_text text not null, stem_media_id uuid references media_files(id),
  direction text not null default 'ltr' check (direction in ('ltr','rtl')),
  option_count int not null default 4 check (option_count between 2 and 5),
  score_weight numeric(6,2) not null default 1 check (score_weight > 0),
  difficulty text check (difficulty in ('easy','medium','hard')),
  status question_status not null default 'draft',
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ix_questions_school_subject on questions (school_id, subject_id, status);

create table question_options (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),   -- denormalisasi untuk RLS
  question_id uuid not null references questions(id) on delete cascade,
  label char(1) not null,              -- A..E
  content_text text, content_media_id uuid references media_files(id),
  is_correct boolean not null default false,
  sort_order int not null default 0,
  unique (question_id, label),
  constraint ck_option_not_empty check (content_text is not null or content_media_id is not null)
);
-- tepat satu jawaban benar per soal (pilihan ganda tunggal)
create unique index uq_question_one_correct on question_options (question_id) where is_correct;

create table exams (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  academic_year_id uuid not null references academic_years(id),
  term_id uuid not null references terms(id),
  subject_id uuid not null references subjects(id),
  title text not null, instructions text,
  duration_minutes int not null check (duration_minutes between 5 and 240),
  scheduled_start_at timestamptz not null,
  scheduled_end_at timestamptz not null,
  shuffle_questions boolean not null default true,
  shuffle_options boolean not null default true,
  result_release release_policy not null default 'after_window',
  passing_score numeric(5,2),
  status exam_status not null default 'draft',
  created_by uuid references users(id),
  published_at timestamptz,
  results_released_at timestamptz,
  results_released_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ck_exam_window check (scheduled_end_at > scheduled_start_at)
);

create table exam_classes (
  school_id uuid not null references schools(id),
  exam_id uuid not null references exams(id) on delete cascade,
  class_id uuid not null references classes(id),
  primary key (exam_id, class_id)
);

create table exam_questions (
  school_id uuid not null references schools(id),
  exam_id uuid not null references exams(id) on delete cascade,
  question_id uuid not null references questions(id),
  position int not null,
  primary key (exam_id, question_id),
  unique (exam_id, position)
);

create table exam_package_versions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  exam_id uuid not null references exams(id),
  version int not null,
  checksum text not null,
  storage_key text not null,
  answer_key jsonb not null,          -- snapshot kunci & bobot; TIDAK pernah dikirim ke klien
  question_count int not null,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (exam_id, version)
);

create table exam_participants (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  exam_id uuid not null references exams(id),
  package_version_id uuid not null references exam_package_versions(id),
  student_id uuid not null references students(id),
  status participant_status not null default 'invited',
  shuffle_seed text,                    -- seed acak deterministik per peserta
  session_token_hash text,
  server_deadline_at timestamptz,
  started_at timestamptz, submitted_at timestamptz,
  submit_reason submit_reason,
  score numeric(5,2), correct_count int, total_count int,
  integrity_flag_count int not null default 0,
  last_seen_at timestamptz,
  unique (exam_id, student_id)
);
create index ix_participants_exam_status on exam_participants (exam_id, status);

create table exam_answers (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  participant_id uuid not null references exam_participants(id) on delete cascade,
  question_id uuid not null references questions(id),
  selected_option_id uuid references question_options(id),
  client_revision int not null default 1,
  is_flagged boolean not null default false, -- "ragu", disinkronkan dari perangkat
  client_updated_at timestamptz,
  server_received_at timestamptz not null default now(),
  is_late boolean not null default false,
  unique (participant_id, question_id)
);
create index ix_exam_answers_participant on exam_answers (participant_id);

create table exam_events (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  participant_id uuid not null references exam_participants(id) on delete cascade,
  event_uuid uuid not null,
  type event_type not null,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  meta jsonb,
  unique (participant_id, event_uuid)
);
create index ix_exam_events_participant_type on exam_events (participant_id, type);

create table exam_deadline_extensions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  participant_id uuid not null references exam_participants(id),
  extra_minutes int not null check (extra_minutes between 1 and 120),
  reason text not null,
  granted_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
```

## 6. P2 — Absensi & Biometrik

```sql
create table attendance_devices (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  serial text not null unique,
  name text not null, location text,
  mode device_mode not null default 'qr',
  secret_ciphertext text not null,   -- AES-GCM; kunci master di env/KMS (bukan hash: HMAC butuh secret asli)
  key_version int not null default 1,
  firmware_version text,
  status device_status not null default 'active',
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);

create table attendance_settings (
  school_id uuid primary key references schools(id),
  check_in_open time not null default '06:00',
  late_after time not null default '07:15',
  absent_after time not null default '09:00',
  face_threshold numeric(4,3) not null default 0.720,
  updated_at timestamptz not null default now()
);

create table attendance_events (
  id bigserial primary key,
  school_id uuid not null references schools(id),
  device_id uuid not null references attendance_devices(id),
  event_uuid uuid not null,
  student_id uuid references students(id),
  qr_token text,
  captured_at timestamptz not null,
  received_at timestamptz not null default now(),
  source attendance_source not null default 'qr',
  match_score numeric(4,3),
  result event_result not null,
  raw jsonb,
  unique (school_id, device_id, event_uuid)
);
create index ix_attendance_events_school_time on attendance_events (school_id, received_at desc);
create index ix_attendance_events_student on attendance_events (student_id, captured_at desc);

create table attendance_daily (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  student_id uuid not null references students(id),
  attendance_date date not null,
  status attendance_status not null,
  check_in_at timestamptz,
  source attendance_source not null,
  device_id uuid references attendance_devices(id),
  note text,
  locked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, student_id, attendance_date)
);
create index ix_attendance_daily_school_date on attendance_daily (school_id, attendance_date, status);

create table attendance_corrections (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  attendance_daily_id uuid not null references attendance_daily(id),
  old_status attendance_status not null,
  new_status attendance_status not null,
  reason text not null,
  requested_by uuid not null references users(id),
  approved_by uuid references users(id),
  created_at timestamptz not null default now()
);

create table biometric_consents (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  student_id uuid not null references students(id),
  guardian_id uuid not null references guardians(id),
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  document_media_id uuid references media_files(id)
);

create table face_enrollments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  student_id uuid not null references students(id),
  embedding vector(512) not null,
  model_version text not null,
  quality numeric(4,3),
  consent_id uuid not null references biometric_consents(id),
  status text not null default 'active' check (status in ('active','revoked')),
  created_at timestamptz not null default now()
);
create unique index uq_face_active_per_student on face_enrollments (student_id) where status = 'active';
create index ix_face_embedding on face_enrollments using ivfflat (embedding vector_cosine_ops) with (lists = 100);
```

## 7. P3 — Keuangan (Double-Entry)

### 7.1 Prinsip akuntansi yang dipakai

- **Jurnal append-only**; tidak ada update/delete pada entri `posted`.
- **Setiap baris jurnal**: salah satu `debit` atau `credit` > 0 (bukan keduanya, bukan nol).
- **Setiap entri**: Σdebit = Σkredit, ditegakkan trigger deferred.
- **Dana = dimensi** (`fund_component_id`) pada baris pendapatan/beban/ekuitas. Saldo dana = Σ(kredit − debit) baris ber-dana.
- **Kas** dicatat pada akun aset (`is_cash = true`), dengan `custodian_user_id` sebagai penanda siapa memegang.
- **Pendapatan diakui saat pembayaran diterima (cash basis)**; tagihan siswa adalah sub-ledger operasional, bukan akun piutang GL. Ini keputusan sadar agar sederhana dan tetap auditable.
- **Pinjaman antar-komponen** = jurnal `Dr EKUITAS_DANA` (dimensi dana pemberi) / `Cr EKUITAS_DANA` (dimensi dana penerima) + kontrak di `internal_loans`. Outstanding tidak dihitung ulang dari GL, tetapi dari kontrak (dan direkonsiliasi job harian).
- **Serah-terima kas** = jurnal aset antar-akun kas (tidak mengubah saldo dana) + catatan kustodian di `custody_transfers`.

### 7.2 Tabel

```sql
create table fund_components (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  code text not null, name text not null,
  kind text not null check (kind in ('tuition','development','exam','other_income','operational')),
  is_restricted boolean not null default true,
  default_custodian_user_id uuid references users(id),
  is_active boolean not null default true,
  unique (school_id, code)
);

create table accounts (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  code text not null, name text not null,
  type account_type not null,
  normal_balance text not null check (normal_balance in ('debit','credit')),
  is_cash boolean not null default false,
  custodian_user_id uuid references users(id),
  is_system boolean not null default false,
  is_active boolean not null default true,
  unique (school_id, code),
  constraint ck_cash_custodian check (not is_cash or custodian_user_id is not null)
);

create table fiscal_periods (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  period_start date not null, period_end date not null,
  status period_status not null default 'open',
  closed_by uuid references users(id), closed_at timestamptz,
  unique (school_id, period_start),
  constraint ck_period_range check (period_end > period_start)
);

create table document_sequences (
  school_id uuid not null references schools(id),
  doc_type text not null,        -- journal_entry | receipt | invoice
  period_key text not null,      -- 2027-01
  last_value bigint not null default 0,
  primary key (school_id, doc_type, period_key)
);

create table journal_entries (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  entry_no text not null,
  entry_date date not null,
  description text not null,
  source_type text not null,     -- payment|expense|transfer|loan|loan_repayment|adjustment|opening
  source_id uuid,
  status journal_status not null default 'draft',   -- posted hanya setelah baris lengkap & balance
  reversal_of_entry_id uuid references journal_entries(id),
  created_by uuid not null references users(id),
  posted_by uuid references users(id),
  posted_at timestamptz,
  unique (school_id, entry_no)
);
create index ix_journal_entries_school_date on journal_entries (school_id, entry_date desc);

create table journal_lines (
  id bigserial primary key,
  school_id uuid not null references schools(id),
  entry_id uuid not null references journal_entries(id) on delete restrict,
  line_no int not null,
  account_id uuid not null references accounts(id),
  fund_component_id uuid references fund_components(id),
  debit numeric(18,2) not null default 0,
  credit numeric(18,2) not null default 0,
  memo text,
  constraint ck_line_one_side check (
    (debit > 0 and credit = 0) or (credit > 0 and debit = 0)
  ),
  unique (entry_id, line_no)
);
create index ix_journal_lines_entry on journal_lines (entry_id);
create index ix_journal_lines_fund on journal_lines (fund_component_id) where fund_component_id is not null;
create index ix_journal_lines_account on journal_lines (account_id);

create table invoices (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  student_id uuid not null references students(id),
  fund_component_id uuid not null references fund_components(id),
  academic_year_id uuid not null references academic_years(id),
  term_id uuid references terms(id),
  period_key text not null,         -- 2027-01
  amount numeric(18,2) not null check (amount > 0),
  discount_amount numeric(18,2) not null default 0 check (discount_amount >= 0),
  due_date date not null,
  status invoice_status not null default 'open',
  created_at timestamptz not null default now(),
  unique (student_id, fund_component_id, period_key)
);
create index ix_invoices_school_status_due on invoices (school_id, status, due_date);

create table invoice_schedules (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  fund_component_id uuid not null references fund_components(id),
  academic_year_id uuid not null references academic_years(id),
  term_id uuid references terms(id),
  class_id uuid references classes(id),
  grade_level int,
  amount numeric(18,2) not null,
  due_day int not null check (due_day between 1 and 28),
  recurrence text not null default 'monthly' check (recurrence in ('once','monthly')),
  is_active boolean not null default true
);

create table payments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  student_id uuid not null references students(id),
  receipt_no text not null,
  paid_at timestamptz not null,
  method payment_method not null,
  cash_account_id uuid not null references accounts(id),
  amount numeric(18,2) not null check (amount > 0),
  received_by_user_id uuid not null references users(id),
  journal_entry_id uuid not null references journal_entries(id),
  status journal_status not null default 'posted',
  note text,
  unique (school_id, receipt_no)
);
create index ix_payments_school_date on payments (school_id, paid_at desc);

create table payment_allocations (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  payment_id uuid not null references payments(id) on delete cascade,
  invoice_id uuid not null references invoices(id),
  amount numeric(18,2) not null check (amount > 0),
  unique (payment_id, invoice_id)
);

-- kelebihan bayar = LIABILITAS (bukan dana), dengan sub-ledger per siswa
create table student_credits (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  student_id uuid not null references students(id),
  source_payment_id uuid references payments(id),
  amount numeric(18,2) not null check (amount > 0),
  remaining numeric(18,2) not null check (remaining >= 0),
  status text not null default 'open' check (status in ('open','applied','refunded','void')),
  created_at timestamptz not null default now()
);
create index ix_student_credits_open on student_credits (school_id, student_id) where status = 'open';

create table custody_transfers (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  fund_component_id uuid not null references fund_components(id),
  from_cash_account_id uuid not null references accounts(id),
  to_cash_account_id uuid not null references accounts(id),
  amount numeric(18,2) not null check (amount > 0),
  transferred_at timestamptz not null,
  received_by_user_id uuid not null references users(id),
  journal_entry_id uuid not null references journal_entries(id),
  status journal_status not null default 'posted'
);

create table expense_requests (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  fund_component_id uuid not null references fund_components(id),
  title text not null, description text,
  category text not null,
  amount numeric(18,2) not null check (amount > 0),
  expense_date date not null,
  cash_account_id uuid references accounts(id),   -- akun kas pembayar, dipilih saat pembayaran
  receipt_media_id uuid references media_files(id),
  status expense_status not null default 'draft',
  requested_by uuid not null references users(id),
  approved_by uuid references users(id),
  approved_at timestamptz,
  paid_at timestamptz,
  journal_entry_id uuid references journal_entries(id),
  created_at timestamptz not null default now()
);
create index ix_expenses_school_status on expense_requests (school_id, status, expense_date desc);

create table internal_loans (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  from_fund_id uuid not null references fund_components(id),
  to_fund_id uuid not null references fund_components(id),
  principal_amount numeric(18,2) not null check (principal_amount > 0),
  outstanding_amount numeric(18,2) not null check (outstanding_amount >= 0),
  start_date date not null, due_date date not null,
  purpose text,
  status loan_status not null default 'proposed',
  approved_by uuid references users(id),
  disbursement_entry_id uuid references journal_entries(id),
  agreement_media_id uuid references media_files(id),
  created_at timestamptz not null default now(),
  constraint ck_loan_distinct_funds check (from_fund_id <> to_fund_id)
);

create table loan_installments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  loan_id uuid not null references internal_loans(id) on delete cascade,
  due_date date not null,
  amount numeric(18,2) not null check (amount > 0),
  paid_amount numeric(18,2) not null default 0 check (paid_amount >= 0),
  paid_at timestamptz,
  journal_entry_id uuid references journal_entries(id)
);

create table finance_settings (
  school_id uuid primary key references schools(id),
  default_cash_account_id uuid references accounts(id),
  default_bank_account_id uuid references accounts(id),
  updated_at timestamptz not null default now()
);
```

### 7.3 Trigger & fungsi wajib

```sql
-- 1) updated_at otomatis
create or replace function set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

-- 2) jurnal harus balance (deferred: dicek saat commit)
create or replace function check_journal_balance() returns trigger language plpgsql as $$
declare d numeric; c numeric;
begin
  select coalesce(sum(debit),0), coalesce(sum(credit),0) into d, c
  from journal_lines where entry_id = new.entry_id;
  if d <> c then
    raise exception 'JOURNAL_NOT_BALANCED entry=% debit=% credit=%', new.entry_id, d, c;
  end if;
  return new;
end $$;

-- 3) jurnal posted tidak boleh diubah/dihapus
create or replace function forbid_posted_mutation() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'posted' then raise exception 'POSTED_ENTRY_IMMUTABLE'; end if;
    return old;
  end if;
  if old.status = 'posted' then raise exception 'POSTED_ENTRY_IMMUTABLE'; end if;
  return new;
end $$;

-- 3b) baris jurnal terkunci begitu entri posted (termasuk INSERT susulan)
create or replace function forbid_posted_line_mutation() returns trigger language plpgsql as $$
declare s journal_status;
begin
  select status into s from journal_entries
   where id = case when tg_op = 'DELETE' then old.entry_id else new.entry_id end;
  if s is null then raise exception 'ENTRY_NOT_FOUND'; end if;
  if s = 'posted' then raise exception 'POSTED_LINES_IMMUTABLE'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create trigger trg_journal_lines_lock
  before insert or update or delete on journal_lines
  for each row execute function forbid_posted_line_mutation();

-- 3c) balance dicek saat commit, bukan per baris
create constraint trigger trg_journal_balance
  after insert or update or delete on journal_lines
  deferrable initially deferred
  for each row execute function check_journal_balance();

-- 3d) dimensi dana wajib konsisten dengan tipe akun
create or replace function check_fund_dimension() returns trigger language plpgsql as $$
declare t account_type;
begin
  select type into t from accounts where id = new.account_id;
  if t in ('revenue','expense','equity') and new.fund_component_id is null then
    raise exception 'FUND_REQUIRED_FOR_%', t;
  end if;
  if t in ('asset','liability') and new.fund_component_id is not null then
    raise exception 'FUND_NOT_ALLOWED_FOR_%', t;
  end if;
  return new;
end $$;

create trigger trg_journal_fund_dimension
  before insert or update on journal_lines
  for each row execute function check_fund_dimension();

-- 4) periode harus open
create or replace function check_period_open() returns trigger language plpgsql as $$
declare s period_status;
begin
  select status into s from fiscal_periods
   where school_id = new.school_id
     and new.entry_date between period_start and period_end;
  if s is null then raise exception 'NO_FISCAL_PERIOD'; end if;
  if s = 'closed' then raise exception 'PERIOD_CLOSED'; end if;
  return new;
end $$;

-- 5) nomor dokumen atomik
create or replace function next_document_no(
  p_school uuid, p_type text, p_period text, p_prefix text
) returns text language plpgsql as $$
declare v bigint;
begin
  insert into document_sequences (school_id, doc_type, period_key, last_value)
  values (p_school, p_type, p_period, 0)
  on conflict (school_id, doc_type, period_key) do nothing;

  update document_sequences
     set last_value = last_value + 1
   where school_id = p_school and doc_type = p_type and period_key = p_period
  returning last_value into v;

  return p_prefix || '-' || p_period || '-' || lpad(v::text, 5, '0');
end $$;
```

**Aturan posting:** entri dibuat `draft` → baris dimasukkan → aplikasi memvalidasi ≥2 baris dan keseimbangan → `UPDATE ... SET status='posted', posted_at=now()` dalam transaksi yang sama. Setelah `posted`, baris tidak dapat diubah, ditambah, atau dihapus; koreksi hanya lewat jurnal balik.

### 7.4 View saldo & laporan

```sql
create view v_fund_balances as
select school_id, fund_component_id,
       sum(credit - debit) as balance
from journal_lines
where fund_component_id is not null
group by school_id, fund_component_id;

create view v_cash_balances as
select l.school_id, l.account_id, a.custodian_user_id,
       sum(l.debit - l.credit) as balance
from journal_lines l
join accounts a on a.id = l.account_id
where a.is_cash
group by l.school_id, l.account_id, a.custodian_user_id;

create view v_trial_balance as
select l.school_id, l.account_id,
       sum(l.debit) as total_debit,
       sum(l.credit) as total_credit,
       sum(l.debit - l.credit) as balance
from journal_lines l
group by l.school_id, l.account_id;

create view v_student_outstanding as
select i.school_id, i.student_id,
       sum(i.amount - i.discount_amount) as total_billed,
       coalesce(sum(pa.amount), 0) as total_paid,
       sum(i.amount - i.discount_amount) - coalesce(sum(pa.amount), 0) as outstanding
from invoices i
left join payment_allocations pa on pa.invoice_id = i.id
where i.status <> 'void'
group by i.school_id, i.student_id;
```

## 8. P4 — Notifikasi & Read Model

```sql
create table device_tokens (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references schools(id),
  user_id uuid not null references users(id) on delete cascade,
  platform text not null check (platform in ('android','ios')),
  token text not null,
  last_seen_at timestamptz not null default now(),
  unique (user_id, token)
);

create table notifications (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id),
  user_id uuid not null references users(id),
  type text not null,               -- attendance.checkin | invoice.created | payment.received
  title text not null, body text not null,
  data jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index ix_notifications_user_unread on notifications (user_id, created_at desc) where read_at is null;

-- read model wali: kehadiran bulanan
create view v_guardian_attendance as
select gs.school_id, gs.guardian_id, ad.student_id,
       date_trunc('month', ad.attendance_date)::date as month,
       count(*) filter (where ad.status = 'present') as present,
       count(*) filter (where ad.status = 'late')    as late,
       count(*) filter (where ad.status = 'absent')  as absent,
       count(*) filter (where ad.status in ('excused','sick')) as excused
from attendance_daily ad
join guardian_students gs on gs.student_id = ad.student_id
group by gs.school_id, gs.guardian_id, ad.student_id, 4;

-- read model nilai
create view v_exam_results as
select p.school_id, p.student_id, e.id as exam_id, e.title, e.subject_id,
       p.score, p.correct_count, p.total_count, p.submitted_at
from exam_participants p
join exams e on e.id = p.exam_id
where p.status = 'submitted';
```

## 9. RLS (Wajib, Semua Tabel Domain)

```sql
-- diterapkan via loop migrasi untuk semua tabel dengan kolom school_id
alter table <t> enable row level security;
alter table <t> force row level security;
create policy tenant_isolation on <t>
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);

-- tabel tanpa school_id (users, schools, audit_logs) mendapat policy khusus
create policy users_tenant on users
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy users_platform on users
  using (school_id is null and current_setting('app.role', true) = 'platform_admin')
  with check (school_id is null and current_setting('app.role', true) = 'platform_admin');
```

Catatan:
- `nullif(current_setting('app.school_id', true), '')` dipakai agar konteks yang belum diset menghasilkan `NULL` (nol baris), bukan error cast. Koneksi tanpa konteks tidak pernah melihat data.
- Role runtime `app_rw` **tidak** memiliki `BYPASSRLS`; owner tabel (`simos`) adalah superuser dan menembus RLS, jadi API dilarang memakai kredensial owner.
- `audit_logs` **append-only** untuk `app_rw`: `REVOKE UPDATE, DELETE` (migrasi `0004`, diulang oleh `deploy/set-app-role.sh` setelah restore). `actor_user_id` memakai `on delete set null` agar jejak tidak hilang saat user dihapus.
- `sessions`, `audit_logs`, `outbox_events` membawa `school_id` NULL untuk konteks platform; policy `*_platform` hanya aktif saat `app.role = 'platform_admin'`.
- `credential_sequences`, `document_sequences` ikut RLS.
- Tabel anak (`question_options`, `exam_questions`, `exam_classes`) membawa `school_id` denormalisasi + RLS (wajib diisi dari parent; composite FK `(school_id, parent_id)` disarankan) agar kunci jawaban tidak bisa dibaca lintas tenant.
- `sessions` dan `device_tokens` membawa `school_id` (NULL untuk platform) + RLS; refresh token tidak boleh terbaca tenant lain.
- `audit_logs`, `outbox_events`, `media_files` dengan `school_id` NULL hanya terlihat pada konteks platform/worker, tidak oleh tenant.
- Worker lintas tenant memakai role `app_worker` dengan policy hanya pada `outbox_events`; tidak ada akses ke tabel domain.
- Tabel referensi global (`permissions`, `role_permissions`, `sub_role_catalog`, `sub_role_permissions`) tanpa RLS; `app_rw` hanya boleh `select` (migrasi `0006`).
- `user_roles` menegakkan cakupan lewat `ck_user_roles_scope`: `role = 'platform_admin'` ⇔ `school_id IS NULL`; keunikan memakai indeks parsial per sekolah/platform.
- Role `app_rw` **tidak** memiliki `BYPASSRLS`.

## 10. Indeks Kritis (Ringkasan)

| Tabel | Indeks | Alasan |
|---|---|---|
| `users` | `(school_id, username)` unik parsial | login cepat & unik |
| `assignments` | `(school_id, user_id, permission_code, resource_type, resource_id)` | cek izin per request |
| `exam_participants` | `(exam_id, student_id)` unik | satu sesi per siswa |
| `exam_answers` | `(participant_id, question_id)` unik | idempotensi jawaban |
| `attendance_daily` | `(school_id, student_id, attendance_date)` unik | dedupe harian |
| `attendance_events` | `(school_id, device_id, event_uuid)` unik | idempotensi IoT |
| `journal_lines` | `(fund_component_id)`, `(account_id)`, `(entry_id)` | laporan saldo |
| `invoices` | `(student_id, fund_component_id, period_key)` unik | cegah tagihan ganda |
| `payments` | `(school_id, receipt_no)` unik | kuitansi unik |
| `audit_logs` | `(school_id, created_at desc)` | investigasi |

## 11. Catatan Skala & Operasional

- Volume pilot: ±500 siswa, ±50 staf, 1 ujian/mapel/kelas. Skema ini nyaman sampai puluhan ribu siswa per tenant.
- Partisi masa depan: `attendance_events`, `audit_logs`, `journal_lines` per bulan.
- Job harian: (a) tandai absen setelah `absent_after`, (b) rekonsiliasi `internal_loans.outstanding` vs jurnal, (c) cek jurnal tidak balance, (d) bersihkan sesi kedaluwarsa.
- Job bulanan: tutup periode (manual oleh `kepala_tu`), arsip paket ujian lama.
- Backup: `pg_dump` harian + WAL archiving; uji restore bulanan.
