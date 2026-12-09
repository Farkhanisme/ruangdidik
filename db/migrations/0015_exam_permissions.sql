-- 0015: izin modul ujian (T4.3) + kolom versi untuk optimistic concurrency.

insert into permissions (code, module, description) values
  ('exam.read', 'exam', 'Melihat bank soal dan ujian'),
  ('exam.manage', 'exam', 'Mengelola bank soal dan ujian')
on conflict (code) do nothing;

insert into role_permissions (role, permission_code) values
  ('school_admin', 'exam.read'),
  ('school_admin', 'exam.manage'),
  ('principal', 'exam.read'),
  ('teacher_staff', 'exam.read')
on conflict do nothing;

alter table questions add column version int not null default 1;
