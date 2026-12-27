-- Unified Recordings — department-scoped communications + access control.
--
-- Adds practice departments (Personal Injury / Family Law) and a communication
-- channel to recordings, a department-membership table for granting a colleague
-- access to a single department, and RLS that restricts recordings (and their
-- child tables) to the requesting user's department scope. An authenticated user
-- with NO membership rows is UNRESTRICTED (firm-wide); any membership rows make
-- them RESTRICTED to just those departments.

alter table public.mio_recordings add column if not exists department text;
alter table public.mio_recordings add column if not exists channel text;
alter table public.mio_recordings add column if not exists missed boolean not null default false;
alter table public.mio_recordings add column if not exists disposition text;

create index if not exists mio_recordings_department_idx on public.mio_recordings (department, started_at desc);

-- Department grants. Absence of rows = unrestricted (firm-wide) access.
create table if not exists public.mio_department_memberships (
  user_id uuid not null references auth.users(id) on delete cascade,
  department text not null,
  granted_by uuid,
  created_at timestamptz not null default now(),
  primary key (user_id, department)
);
alter table public.mio_department_memberships enable row level security;
revoke all on public.mio_department_memberships from public, anon, authenticated;
grant all on public.mio_department_memberships to service_role;

-- The departments the current user is restricted to (empty array = unrestricted).
create or replace function public.user_department_scope()
returns text[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(department order by department), '{}'::text[])
  from public.mio_department_memberships
  where user_id = auth.uid();
$$;
revoke all on function public.user_department_scope() from public, anon;
grant execute on function public.user_department_scope() to authenticated, service_role;

create or replace function public.can_access_department(department text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select not exists (select 1 from public.mio_department_memberships where user_id = auth.uid())
      or (department is not null and department = any(public.user_department_scope()));
$$;
revoke all on function public.can_access_department(text) from public, anon;
grant execute on function public.can_access_department(text) to authenticated, service_role;

-- Recordings: firm staff + department scope.
drop policy if exists "mio_recordings staff select" on public.mio_recordings;
create policy "mio_recordings staff select" on public.mio_recordings for select to authenticated
  using (public.is_firm_staff() and public.can_access_department(department));

-- Child tables: resolve the parent recording's department for the same scope.
drop policy if exists "mio_recording_segments staff select" on public.mio_recording_segments;
create policy "mio_recording_segments staff select" on public.mio_recording_segments for select to authenticated
  using (public.is_firm_staff() and public.can_access_department(
    (select department from public.mio_recordings r where r.id = recording_id)
  ));

drop policy if exists "mio_recording_candidates staff select" on public.mio_recording_candidates;
create policy "mio_recording_candidates staff select" on public.mio_recording_candidates for select to authenticated
  using (public.is_firm_staff() and public.can_access_department(
    (select department from public.mio_recordings r where r.id = recording_id)
  ));

drop policy if exists "mio_recording_participants staff select" on public.mio_recording_participants;
create policy "mio_recording_participants staff select" on public.mio_recording_participants for select to authenticated
  using (public.is_firm_staff() and public.can_access_department(
    (select department from public.mio_recordings r where r.id = recording_id)
  ));

drop policy if exists "mio_recording_task_suggestions staff select" on public.mio_recording_task_suggestions;
create policy "mio_recording_task_suggestions staff select" on public.mio_recording_task_suggestions for select to authenticated
  using (public.is_firm_staff() and public.can_access_department(
    (select department from public.mio_recordings r where r.id = recording_id)
  ));

