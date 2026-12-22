-- Department-scoped access for matters + firm-wide accounting exclusion.
--
-- Extends the department-membership model (20261223000000) so a department-
-- restricted colleague can see Personal Injury matters (and their recordings)
-- but NOT Family Law matters, other-department matters, or firm-wide accounting.
-- A user with NO membership rows remains unrestricted (firm-wide).

alter table public.matters add column if not exists department text;
create index if not exists matters_department_idx on public.matters (department);

-- Map a matter_type to a practice department. Null = unclassified (restricted
-- users cannot see it; unrestricted users can).
create or replace function public.matter_department(matter_type text)
returns text
language sql stable set search_path = ''
as $$
  select case
    when lower(coalesce(matter_type, '')) like '%personal injury%' then 'personal_injury'
    when lower(trim(matter_type)) = 'pi' then 'personal_injury'
    when lower(coalesce(matter_type, '')) like '%family%' then 'family_law'
    else null
  end;
$$;
revoke all on function public.matter_department(text) from public, anon;
grant execute on function public.matter_department(text) to authenticated, service_role;

-- True when the current user is department-restricted (has membership rows).
create or replace function public.is_department_restricted()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.mio_department_memberships where user_id = auth.uid());
$$;
revoke all on function public.is_department_restricted() from public, anon;
grant execute on function public.is_department_restricted() to authenticated, service_role;

-- Matters: unrestricted staff see all; restricted staff see only their
-- department's matters (explicit `department` overrides the matter_type mapping).
drop policy if exists "matters staff select" on public.matters;
create policy "matters staff select" on public.matters for select to authenticated
  using (public.can_access_department(coalesce(department, public.matter_department(matter_type))));

-- Firm-wide accounting: department-restricted users are denied entirely.
drop policy if exists "billing entries owner select" on public.mio_billing_entries;
create policy "billing entries owner select" on public.mio_billing_entries for select to authenticated
  using (auth.uid() = user_id and not public.is_department_restricted());

drop policy if exists "billing rates owner select" on public.mio_billing_rates;
create policy "billing rates owner select" on public.mio_billing_rates for select to authenticated
  using (auth.uid() = user_id and not public.is_department_restricted());
