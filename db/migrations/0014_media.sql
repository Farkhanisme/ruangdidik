-- 0014: media files + kolom media yang ditunda dari 0013 (T4.2).
-- Berkas disimpan di MEDIA_ROOT (default /data/media) dan disajikan Caddy
-- lewat /media/*. Nama file UUID, bukan data pribadi.

insert into permissions (code, module, description) values
  ('media.upload', 'media', 'Mengunggah gambar/media soal')
on conflict (code) do nothing;

insert into role_permissions (role, permission_code) values
  ('school_admin', 'media.upload'),
  ('teacher_staff', 'media.upload')
on conflict do nothing;

create table media_files (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id),
  storage_key text not null unique, -- {school_id}/{uuid}.{ext}
  mime text not null,
  size_bytes bigint not null check (size_bytes > 0),
  sha256 text not null,
  uploaded_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index ix_media_school on media_files (school_id, created_at desc);

alter table students
  add column photo_media_id uuid references media_files (id) on delete set null;
alter table question_groups
  add column stimulus_media_id uuid references media_files (id) on delete set null;
alter table questions
  add column stem_media_id uuid references media_files (id) on delete set null;
alter table question_options
  add column content_media_id uuid references media_files (id) on delete set null;

-- Opsi boleh berupa teks atau gambar (sebelumnya teks wajib karena media belum ada).
alter table question_options drop constraint ck_option_not_empty;
alter table question_options
  add constraint ck_option_not_empty check (content_text is not null or content_media_id is not null);

alter table media_files enable row level security;
alter table media_files force row level security;

create policy tenant_isolation on media_files
  using (school_id = nullif(current_setting('app.school_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.school_id', true), '')::uuid);
