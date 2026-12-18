-- 0020: tutup/buka kembali periode beralasan + izin penutupan (T9.10).
alter table fiscal_periods
  add column close_reason text,
  add column reopened_by uuid references users (id),
  add column reopened_at timestamptz,
  add column reopen_reason text;

insert into permissions (code, module, description) values
  ('finance.period.close', 'finance', 'Menutup dan membuka kembali periode fiskal')
on conflict (code) do nothing;

insert into role_permissions (role, permission_code) values
  ('school_admin', 'finance.period.close'),
  ('principal', 'finance.period.close')
on conflict do nothing;
