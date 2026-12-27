-- DENY-BY-DEFAULT authorization for department-scoped communications.
--
-- Replaces the previous "absence of memberships = firm-wide" behavior with an
-- explicit grant model:
--   department = '*'                → firm-wide (all departments + accounting)
--   department = 'personal_injury'  → that department only
--   (no rows)                       → DENIED (nothing)
--
-- This migration is idempotent and runs AFTER the recordings schema + department
-- migrations. It (1) redefines the access functions, (2) requires an explicit firm-wide grant with no automatic backfill, and (3)
-- replaces the production permissive SELECT policies on matters/clients/billing.

-- (1) Access functions (deny by default).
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

create or replace function public.is_firm_wide()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select '*' = any(public.user_department_scope());
$$;
revoke all on function public.is_firm_wide() from public, anon;
grant execute on function public.is_firm_wide() to authenticated, service_role;

create or replace function public.can_access_department(department text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_firm_wide()
      or (department is not null and department = any(public.user_department_scope()));
$$;
revoke all on function public.can_access_department(text) from public, anon;
grant execute on function public.can_access_department(text) to authenticated, service_role;

create or replace function public.can_access_accounting()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_firm_wide();
$$;
revoke all on function public.can_access_accounting() from public, anon;
grant execute on function public.can_access_accounting() to authenticated, service_role;

-- The previous migration created this; drop it so its old semantics don't linger.
-- Removed after its dependent accounting policies are replaced below.

-- (2) No automatic firm-wide grants. An explicit reviewed grant migration follows.

-- (3) Replace permissive SELECT policies with department-scoped versions.
-- matters (production policy name + any testing-branch name).
drop policy if exists "matters staff select" on public.matters;
drop policy if exists "Allow authenticated users to read matters" on public.matters;
create policy "Allow authenticated users to read matters" on public.matters for select to authenticated
  using (public.is_firm_staff() and public.can_access_department(coalesce(department, public.matter_department(matter_type))));

-- clients: firm-wide, or a client tied to at least one accessible matter.
drop policy if exists "Allow authenticated users to read clients" on public.clients;
create policy "Allow authenticated users to read clients" on public.clients for select to authenticated
  using (
    public.is_firm_staff() and (public.is_firm_wide()
    or exists (
      select 1 from public.matters m
      where m.client_id = clients.id
        and public.can_access_department(coalesce(m.department, public.matter_department(m.matter_type)))
    ))
  );

-- billing (firm-wide accounting only) — production + testing policy names.
drop policy if exists "billing entries owner select" on public.mio_billing_entries;
drop policy if exists "mio_billing_entries_select_own" on public.mio_billing_entries;
create policy "mio_billing_entries_select_own" on public.mio_billing_entries for select to authenticated
  using (auth.uid() = user_id and public.is_firm_staff() and public.can_access_accounting());

drop policy if exists "billing rates owner select" on public.mio_billing_rates;
drop policy if exists "mio_billing_rates_select_own" on public.mio_billing_rates;
create policy "mio_billing_rates_select_own" on public.mio_billing_rates for select to authenticated
  using (auth.uid() = user_id and public.is_firm_staff() and public.can_access_accounting());


-- Replace the existing permissive direct-API writes as well as reads.
-- Department-limited coworkers remain read-only pending reviewed matter writes.
do $$
declare tbl text; pol record;
begin
  foreach tbl in array array['matters','clients','mio_billing_entries','mio_billing_rates'] loop
    execute format('alter table public.%I enable row level security', tbl);
    for pol in select policyname from pg_policies
      where schemaname='public' and tablename=tbl and cmd in ('ALL','INSERT','UPDATE','DELETE')
    loop
      execute format('drop policy %I on public.%I',pol.policyname,tbl);
    end loop;
    if tbl in ('matters','clients') then
      execute format('create policy "firm wide insert" on public.%I for insert to authenticated with check (public.is_firm_staff() and public.is_firm_wide())',tbl);
      execute format('create policy "firm wide update" on public.%I for update to authenticated using (public.is_firm_staff() and public.is_firm_wide()) with check (public.is_firm_staff() and public.is_firm_wide())',tbl);
      execute format('create policy "firm wide delete" on public.%I for delete to authenticated using (public.is_firm_staff() and public.is_firm_wide())',tbl);
    else
      execute format('create policy "firm wide insert" on public.%I for insert to authenticated with check (auth.uid() = user_id and public.is_firm_staff() and public.is_firm_wide())',tbl);
      execute format('create policy "firm wide update" on public.%I for update to authenticated using (auth.uid() = user_id and public.is_firm_staff() and public.is_firm_wide()) with check (auth.uid() = user_id and public.is_firm_staff() and public.is_firm_wide())',tbl);
      execute format('create policy "firm wide delete" on public.%I for delete to authenticated using (auth.uid() = user_id and public.is_firm_staff() and public.is_firm_wide())',tbl);
    end if;
  end loop;
end $$;
drop function if exists public.is_department_restricted();

-- Jobs / audit payloads may refer to multiple departments.
drop policy if exists "mio_recording_import_jobs staff select" on public.mio_recording_import_jobs;
drop policy if exists "mio_recording_import_jobs firm wide select" on public.mio_recording_import_jobs;
create policy "mio_recording_import_jobs firm wide select" on public.mio_recording_import_jobs
for select to authenticated using (public.is_firm_staff() and public.is_firm_wide());
drop policy if exists "mio_recording_audit_events staff select" on public.mio_recording_audit_events;
drop policy if exists "mio_recording_audit_events firm wide select" on public.mio_recording_audit_events;
create policy "mio_recording_audit_events firm wide select" on public.mio_recording_audit_events
for select to authenticated using (public.is_firm_staff() and public.is_firm_wide());
