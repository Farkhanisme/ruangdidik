-- 0007: katalog permission awal + grant peran (docs/04 F.3).
-- Katalog penuh menyusul saat modul akademik/keuangan ada; migrasi ini hanya
-- menutup permission yang sudah dipakai endpoint.

insert into permissions (code, module, description) values
  ('user.create', 'identity', 'Membuat akun pengguna sekolah'),
  ('user.read', 'identity', 'Melihat daftar pengguna'),
  ('user.reset_password', 'identity', 'Mereset password pengguna'),
  ('user.update', 'identity', 'Mengubah data pengguna')
on conflict (code) do nothing;

insert into role_permissions (role, permission_code) values
  ('school_admin', 'user.create'),
  ('school_admin', 'user.read'),
  ('school_admin', 'user.reset_password'),
  ('school_admin', 'user.update'),
  ('principal', 'user.read')
on conflict do nothing;
