-- 0013: bank soal, ujian, peserta, jawaban (docs/03 §5, T4.1).
-- Kolom *_media_id ditunda: tabel media_files baru ada bersama M4.2.
-- answer_key sengaja hanya dilindungi RLS tenant; pemisahan baca kunci jawaban
-- dari peserta dijaga di API (T4.2/T4.5), bukan policy baris.

create type question_status as enum ('draft', 'review', 'approved', 'archived');
create type exam_status as enum ('draft', 'published', 'closed', 'archived');
create type release_policy as enum ('immediate', 'after_window', 'manual');
create type participant_status as enum ('invited', 'started', 'submitted', 'expired', 'void');
create type submit_reason as enum ('manual', 'timeout', 'forced');
create type exam_event_type as enum (
  'app_background', 'app_foreground', 'screen_off', 'screenshot_attempt', 'clock_tamper',
  'duplicate_session', 'network_lost', 'network_restored', 'device_changed'
);

create table question_groups (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  subject_id uuid not null references subjects (id),
  title text,
  stimulus_text text,
  direction text not null default 'ltr' check (direction in ('ltr', 'rtl')),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index ix_question_groups_subject on question_groups (school_id, subject_id);

create table questions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  subject_id uuid not null references subjects (id),
  group_id uuid references question_groups (id) on delete set null,
  code text,
  stem_text text not null,
  direction text not null default 'ltr' check (direction in ('ltr', 'rtl')),
  option_count int not null default 4 check (option_count between 2 and 5),
  score_weight numeric(6, 2) not null default 1 check (score_weight > 0),
  difficulty text check (difficulty in ('easy', 'medium', 'hard')),
  status question_status not null default 'draft',
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ix_questions_school_subject on questions (school_id, subject_id, status);
create index ix_questions_group on questions (school_id, group_id);

create table question_options (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  question_id uuid not null references questions (id) on delete cascade,
  label char(1) not null check (label in ('A', 'B', 'C', 'D', 'E')),
  content_text text,
  is_correct boolean not null default false,
  sort_order int not null default 0,
  unique (school_id, question_id, label),
  -- Dibutuhkan FK komposit exam_answers(question_id, selected_option_id).
  unique (question_id, id),
  constraint ck_option_not_empty check (content_text is not null)
);
-- Tepat satu jawaban benar per soal (pilihan ganda tunggal).
create unique index uq_question_one_correct on question_options (question_id) where is_correct;

create table exams (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  academic_year_id uuid not null references academic_years (id),
  term_id uuid not null references terms (id),
  subject_id uuid not null references subjects (id),
  title text not null,
  instructions text,
  duration_minutes int not null check (duration_minutes between 5 and 240),
  scheduled_start_at timestamptz not null,
  scheduled_end_at timestamptz not null,
  shuffle_questions boolean not null default true,
  shuffle_options boolean not null default true,
  result_release release_policy not null default 'after_window',
  passing_score numeric(5, 2) check (passing_score is null or passing_score between 0 and 100),
  status exam_status not null default 'draft',
  created_by uuid references users (id) on delete set null,
  published_at timestamptz,
  results_released_at timestamptz,
  results_released_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ck_exam_window check (scheduled_end_at > scheduled_start_at)
);
create index ix_exams_school_status on exams (school_id, status, scheduled_start_at);

create table exam_classes (
  school_id uuid not null references schools (id),
  exam_id uuid not null references exams (id) on delete cascade,
  class_id uuid not null references classes (id),
  primary key (school_id, exam_id, class_id)
);
create index ix_exam_classes_class on exam_classes (school_id, class_id);

create table exam_questions (
  school_id uuid not null references schools (id),
  exam_id uuid not null references exams (id) on delete cascade,
  question_id uuid not null references questions (id),
  position int not null check (position > 0),
  primary key (school_id, exam_id, question_id),
  unique (school_id, exam_id, position)
);

create table exam_package_versions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  exam_id uuid not null references exams (id),
  version int not null check (version > 0),
  checksum text not null,
  storage_key text not null,
  -- Snapshot kunci & bobot; tidak pernah dikirim ke klien.
  answer_key jsonb not null,
  question_count int not null check (question_count > 0),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (school_id, exam_id, version),
  unique (exam_id, id)
);

create table exam_participants (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  exam_id uuid not null references exams (id),
  package_version_id uuid not null,
  student_id uuid not null references students (id),
  status participant_status not null default 'invited',
  shuffle_seed text,
  session_token_hash text,
  server_deadline_at timestamptz,
  started_at timestamptz,
  submitted_at timestamptz,
  submit_reason submit_reason,
  score numeric(5, 2),
  correct_count int,
  total_count int,
  integrity_flag_count int not null default 0,
  last_seen_at timestamptz,
  unique (school_id, exam_id, student_id),
  -- Paket harus milik ujian yang sama (bukan paket ujian lain di sekolah yang sama).
  foreign key (exam_id, package_version_id)
    references exam_package_versions (exam_id, id)
);
create index ix_participants_exam_status on exam_participants (school_id, exam_id, status);
create index ix_participants_student on exam_participants (school_id, student_id);

create table exam_answers (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  participant_id uuid not null references exam_participants (id) on delete cascade,
  question_id uuid not null references questions (id),
  selected_option_id uuid,
  client_revision int not null default 1 check (client_revision > 0),
  is_flagged boolean not null default false,
  client_updated_at timestamptz,
  server_received_at timestamptz not null default now(),
  is_late boolean not null default false,
  unique (school_id, participant_id, question_id),
  -- Opsi yang dipilih harus milik soal yang sama.
  foreign key (question_id, selected_option_id)
    references question_options (question_id, id)
);
create index ix_exam_answers_participant on exam_answers (school_id, participant_id);

create table exam_events (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  participant_id uuid not null references exam_participants (id) on delete cascade,
  event_uuid uuid not null,
  type exam_event_type not null,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  meta jsonb,
  unique (school_id, participant_id, event_uuid)
);
create index ix_exam_events_participant_type on exam_events (school_id, participant_id, type);

create table exam_deadline_extensions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  participant_id uuid not null references exam_participants (id) on delete cascade,
  extra_minutes int not null check (extra_minutes between 1 and 120),
  reason text not null,
  granted_by uuid not null references users (id),
  created_at timestamptz not null default now()
);
create index ix_exam_extensions_participant on exam_deadline_extensions (school_id, participant_id);

create trigger trg_questions_updated_at before update on questions
  for each row execute function set_updated_at();
create trigger trg_exams_updated_at before update on exams
  for each row execute function set_updated_at();

alter table question_groups enable row level security;
alter table question_groups force row level security;
alter table questions enable row level security;
alter table questions force row level security;
alter table question_options enable row level security;
alter table question_options force row level security;
alter table exams enable row level security;
alter table exams force row level security;
alter table exam_classes enable row level security;
alter table exam_classes force row level security;
alter table exam_questions enable row level security;
alter table exam_questions force row level security;
alter table exam_package_versions enable row level security;
alter table exam_package_versions force row level security;
alter table exam_participants enable row level security;
alter table exam_participants force row level security;
alter table exam_answers enable row level security;
alter table exam_answers force row level security;
alter table exam_events enable row level security;
alter table exam_events force row level security;
alter table exam_deadline_extensions enable row level security;
alter table exam_deadline_extensions force row level security;

create policy tenant_isolation on question_groups
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on questions
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on question_options
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on exams
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on exam_classes
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on exam_questions
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on exam_package_versions
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on exam_participants
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on exam_answers
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on exam_events
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
create policy tenant_isolation on exam_deadline_extensions
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
