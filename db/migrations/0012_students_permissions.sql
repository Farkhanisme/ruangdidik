-- 0012: izin modul siswa (T3.4).

insert into permissions (code, module, description) values
  ('student.read', 'student', 'Melihat data siswa dan wali'),
  ('student.manage', 'student', 'Mendaftarkan siswa, wali, dan enrollment')
on conflict (code) do nothing;

insert into role_permissions (role, permission_code) values
  ('school_admin', 'student.read'),
  ('school_admin', 'student.manage'),
  ('principal', 'student.read'),
  ('teacher_staff', 'student.read')
on conflict do nothing;
