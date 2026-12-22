-- DENY-BY-DEFAULT authorization for department-scoped communications.
--
-- Replaces the previous "absence of memberships = firm-wide" behavior with an
-- explicit grant model:
--   department = '*'                → firm-wide (all departments + accounting)
--   department = 'personal_injury'  → that department only
--   (no rows)                       → DENIED (nothing)
--
-- This migration is idempotent and runs AFTER the recordings schema + department
-- migrations. It (1) redefines the access functions, (2) backfills a firm-wide
-- '*' grant for existing firm staff so their access is preserved, and (3)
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
drop function if exists public.is_department_restricted();

-- (2) Backfill: preserve existing authorized staff as firm-wide. Any firm-staff
-- user with no grants yet gets '*' (the colleague already holding a department
-- grant is left department-restricted).
insert into public.mio_department_memberships (user_id, department)
select u.id, '*'
from auth.users u
where lower(coalesce(u.email, '')) like '%@beveridgelawfirm.com'
  and not exists (select 1 from public.mio_department_memberships m where m.user_id = u.id)
on conflict (user_id, department) do nothing;

-- (3) Replace permissive SELECT policies with department-scoped versions.
-- matters (production policy name + any testing-branch name).
drop policy if exists "matters staff select" on public.matters;
drop policy if exists "Allow authenticated users to read matters" on public.matters;
create policy "Allow authenticated users to read matters" on public.matters for select to authenticated
  using (public.can_access_department(coalesce(department, public.matter_department(matter_type))));

-- clients: firm-wide, or a client tied to at least one accessible matter.
drop policy if exists "Allow authenticated users to read clients" on public.clients;
create policy "Allow authenticated users to read clients" on public.clients for select to authenticated
  using (
    public.is_firm_wide()
    or exists (
      select 1 from public.matters m
      where m.client_id = clients.id
        and public.can_access_department(coalesce(m.department, public.matter_department(m.matter_type)))
    )
  );

-- billing (firm-wide accounting only) — production + testing policy names.
drop policy if exists "billing entries owner select" on public.mio_billing_entries;
drop policy if exists "mio_billing_entries_select_own" on public.mio_billing_entries;
create policy "mio_billing_entries_select_own" on public.mio_billing_entries for select to authenticated
  using (auth.uid() = user_id and public.can_access_accounting());

drop policy if exists "billing rates owner select" on public.mio_billing_rates;
drop policy if exists "mio_billing_rates_select_own" on public.mio_billing_rates;
create policy "mio_billing_rates_select_own" on public.mio_billing_rates for select to authenticated
  using (auth.uid() = user_id and public.can_access_accounting());
