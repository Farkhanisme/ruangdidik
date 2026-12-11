-- 0017: metrik platform lintas tenant untuk dashboard dan alert.
-- SECURITY DEFINER karena app_rw tidak boleh membaca tabel domain tanpa school_id.
create function platform_metrics() returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'schools', (select count(*) from schools where status = 'active'),
    'students', (select count(*) from students where status = 'active'),
    'users', (select count(*) from users where status = 'active'),
    'exams', (select count(*) from exams),
    'activeSessions', (select count(*) from sessions where revoked_at is null and expires_at > now()),
    'outboxPending', (select count(*) from outbox_events where status = 'pending'),
    'outboxOldestSeconds', (
      select coalesce(extract(epoch from now() - min(created_at))::bigint, 0)
        from outbox_events where status = 'pending'
    )
  );
$$;

revoke all on function platform_metrics() from public;
grant execute on function platform_metrics() to app_rw;
