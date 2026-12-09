-- 0016: izin publish + tanda tangan paket ujian (T4.5).

insert into permissions (code, module, description) values
  ('exam.publish', 'exam', 'Menerbitkan ujian dan membuat paket peserta')
on conflict (code) do nothing;

insert into role_permissions (role, permission_code) values
  ('school_admin', 'exam.publish')
on conflict do nothing;

-- HMAC-SHA256 dari checksum paket; rujukan untuk verifikasi aplikasi siswa.
alter table exam_package_versions add column signature text;
