-- 0008: permission untuk mengelola peran & penugasan (T2.4).

insert into permissions (code, module, description) values
  ('role.manage', 'identity', 'Mengatur sub-role dan assignment pengguna')
on conflict (code) do nothing;

insert into role_permissions (role, permission_code) values
  ('school_admin', 'role.manage')
on conflict do nothing;
