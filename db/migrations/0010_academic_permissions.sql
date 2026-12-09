-- 0010: izin modul akademik (T3.2) + katalog sub-role PRD §3.2.
-- sub_role_permissions belum diisi: permission modul absensi/ujian/keuangan
-- belum ada di katalog; grant menyusul bersama modulnya.

insert into permissions (code, module, description) values
  ('academic.read', 'academic', 'Melihat tahun ajaran, semester, kelas, dan mapel'),
  ('academic.manage', 'academic', 'Mengelola tahun ajaran, semester, kelas, dan mapel')
on conflict (code) do nothing;

insert into role_permissions (role, permission_code) values
  ('school_admin', 'academic.read'),
  ('school_admin', 'academic.manage'),
  ('principal', 'academic.read'),
  ('teacher_staff', 'academic.read')
on conflict do nothing;

insert into sub_role_catalog (code, name, applies_to) values
  ('kepala_tu', 'Kepala TU', 'teacher_staff'),
  ('asisten_tu', 'Asisten TU', 'teacher_staff'),
  ('bendahara', 'Bendahara', 'teacher_staff'),
  ('waka_kesiswaan', 'Wakil Kepala Kesiswaan', 'teacher_staff'),
  ('waka_kurikulum', 'Wakil Kepala Kurikulum', 'teacher_staff'),
  ('waka_pengembangan', 'Wakil Kepala Pengembangan', 'teacher_staff'),
  ('wali_kelas', 'Wali Kelas', 'teacher_staff'),
  ('pengawas_ujian', 'Pengawas Ujian', 'teacher_staff')
on conflict (code) do nothing;
