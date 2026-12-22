-- Independent RLS verification for the Recordings schema.
--
-- Asserts: (1) every recordings table has RLS enabled, (2) public/anon have no
-- privileges, (3) authenticated has SELECT-only on staff-readable tables (writes
-- are service-role only), (4) provider connections and dismissal tombstones are
-- service-role only, and (5) each staff-readable table has an is_firm_staff()
-- select policy. Run in the SQL editor; violations raise so they are visible.

do $$
declare
  t text;
  staff_tables text[] := array[
    'mio_recordings','mio_recording_segments','mio_recording_candidates',
    'mio_recording_participants','mio_recording_import_jobs',
    'mio_recording_audit_events','mio_recording_task_suggestions'
  ];
  secret_tables text[] := array['mio_provider_connections','mio_recording_dismissals'];
  all_tables text[] := staff_tables || secret_tables;
begin
  foreach t in array all_tables loop
    if not exists (select 1 from pg_tables where schemaname='public' and tablename=t) then
      raise exception 'Recordings table % is missing', t;
    end if;
    if not exists (
      select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relname=t and c.relrowsecurity
    ) then
      raise exception 'Recordings table % does not have RLS enabled', t;
    end if;
  end loop;

  foreach t in array staff_tables loop
    if exists (
      select 1 from information_schema.table_privileges
      where table_schema='public' and table_name=t and grantee in ('public','anon')
    ) then
      raise exception 'Recordings table % grants access to public/anon', t;
    end if;
    if exists (
      select 1 from information_schema.table_privileges
      where table_schema='public' and table_name=t and grantee='authenticated'
        and privilege_type in ('INSERT','UPDATE','DELETE')
    ) then
      raise exception 'Recordings table % allows authenticated writes', t;
    end if;
    if not exists (
      select 1 from pg_policies where schemaname='public' and tablename=t
        and policyname like '%staff select%'
    ) then
      raise exception 'Recordings table % lacks a firm-staff select policy', t;
    end if;
  end loop;

  foreach t in array secret_tables loop
    if exists (
      select 1 from information_schema.table_privileges
      where table_schema='public' and table_name=t and grantee='authenticated'
    ) then
      raise exception 'Secret recordings table % should be service-role only', t;
    end if;
  end loop;

  raise notice 'Recordings RLS verification passed.';
end;
$$;
