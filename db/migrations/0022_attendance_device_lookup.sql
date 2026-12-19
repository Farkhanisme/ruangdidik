-- 0022: resolusi sekolah untuk batch IoT sebelum konteks tenant ada.

create function attendance_school_by_device(p_serial text) returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select school_id from attendance_devices where serial = p_serial;
$$;

revoke all on function attendance_school_by_device(text) from public;
grant execute on function attendance_school_by_device(text) to app_rw;
