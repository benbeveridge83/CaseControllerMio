-- Paralegal / Court Records authorization hardening.
-- Adds a DB-level staff gate and makes docket monitoring service-role only so
-- client-portal accounts cannot create monitoring jobs via direct DB API access.

-- Staff-only gate for RLS. Mirrors the server-side requireParalegalUser check
-- (firm domain) so client-portal accounts are denied at the database layer too.
create or replace function public.is_firm_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users
    where id = auth.uid()
      and lower(email) like '%@beveridgelawfirm.com'
  );
$$;
revoke all on function public.is_firm_staff() from public, anon;
grant execute on function public.is_firm_staff() to authenticated, service_role;

-- Restrict portal registry reads to firm staff.
drop policy if exists "court portals readable by authenticated" on public.mio_court_portals;
create policy "court portals readable by staff"
  on public.mio_court_portals for select to authenticated using (public.is_firm_staff());

-- Restrict owner-scoped reads to firm staff (cross-account still enforced by user_id).
drop policy if exists "paralegal actions owner select" on public.mio_paralegal_actions;
create policy "paralegal actions owner select"
  on public.mio_paralegal_actions for select
  using (auth.uid() = user_id and public.is_firm_staff());

drop policy if exists "court retrievals owner select" on public.mio_court_retrievals;
create policy "court retrievals owner select"
  on public.mio_court_retrievals for select
  using (auth.uid() = user_id and public.is_firm_staff());

-- Make docket monitoring service-role only: the server route (gated by
-- requireParalegalUser) is the only way to create/read/remove monitoring jobs.
drop policy if exists "mio_court_monitoring_read_own" on public.mio_court_monitoring;
drop policy if exists "mio_court_monitoring_insert_own" on public.mio_court_monitoring;
drop policy if exists "mio_court_monitoring_update_own" on public.mio_court_monitoring;
drop policy if exists "mio_court_monitoring_delete_own" on public.mio_court_monitoring;
revoke all on public.mio_court_monitoring from public, anon, authenticated;
grant all on public.mio_court_monitoring to service_role;
