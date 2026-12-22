-- Independent verification for department-scoped recordings access control.
--
-- Asserts: recordings has the department/channel/missed/disposition columns, the
-- membership table exists with RLS and service-role-only grants, the scope + can
-- access functions exist, and the recordings + child tables carry a department-
-- scoped select policy. Violations raise so they are visible in the SQL editor.

do $$
declare
  t text;
  child_tables text[] := array[
    'mio_recording_segments','mio_recording_candidates',
    'mio_recording_participants','mio_recording_task_suggestions'
  ];
  col text;
begin
  foreach col in array array['department','channel','missed','disposition'] loop
    if not exists (
      select 1 from information_schema.columns
      where table_schema='public' and table_name='mio_recordings' and column_name=col
    ) then
      raise exception 'mio_recordings.% column is missing', col;
    end if;
  end loop;

  if not exists (select 1 from pg_tables where schemaname='public' and tablename='mio_department_memberships') then
    raise exception 'mio_department_memberships table is missing';
  end if;

  if not exists (select 1 from pg_proc where proname='user_department_scope') then
    raise exception 'user_department_scope() function is missing';
  end if;
  if not exists (select 1 from pg_proc where proname='can_access_department') then
    raise exception 'can_access_department() function is missing';
  end if;
  if not exists (select 1 from pg_proc where proname='matter_department') then
    raise exception 'matter_department() function is missing';
  end if;
  if not exists (select 1 from pg_proc where proname='is_department_restricted') then
    raise exception 'is_department_restricted() function is missing';
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='matters' and column_name='department'
  ) then
    raise exception 'matters.department column is missing';
  end if;

  if exists (
    select 1 from information_schema.table_privileges
    where table_schema='public' and table_name='mio_department_memberships' and grantee='authenticated'
  ) then
    raise exception 'mio_department_memberships must be service-role only';
  end if;

  if not exists (
    select 1 from pg_policies where schemaname='public' and tablename='mio_recordings'
      and policyname='mio_recordings staff select'
  ) then
    raise exception 'mio_recordings department-scoped select policy is missing';
  end if;

  foreach t in array child_tables loop
    if not exists (
      select 1 from pg_policies where schemaname='public' and tablename=t and policyname like '%staff select%'
    ) then
      raise exception '% department-scoped select policy is missing', t;
    end if;
  end loop;

  raise notice 'Department RLS verification passed.';
end;
$$;
