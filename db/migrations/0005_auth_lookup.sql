-- 0005: resolusi sekolah sebelum konteks tenant ada (login).
-- SECURITY DEFINER diperlukan karena `app_rw` tidak boleh membaca `schools` tanpa school_id.
-- Fungsi hanya mengembalikan id sekolah aktif untuk kode yang cocok.
create function auth_school_by_code(p_code citext) returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select id from schools where code = p_code and status = 'active';
$$;

revoke all on function auth_school_by_code(citext) from public;
grant execute on function auth_school_by_code(citext) to app_rw;
