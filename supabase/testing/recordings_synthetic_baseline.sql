-- Synthetic baseline for a NEW EMPTY staging database ONLY. Not a production migration.
-- The actual production base schema is not reproduced; these are minimal policy-test fixtures.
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


create table public.clients(id uuid primary key default gen_random_uuid(), name text);
create table public.matters(id uuid primary key default gen_random_uuid(), client_id uuid references public.clients(id), matter_type text);
create table public.mio_billing_entries(id uuid primary key default gen_random_uuid(), user_id uuid);
create table public.mio_billing_rates(id uuid primary key default gen_random_uuid(), user_id uuid);
do $$ declare t text; begin
  foreach t in array array['matters','clients','mio_billing_entries','mio_billing_rates','organizations','positions','app_pages','position_permissions'] loop
    if t in ('organizations','positions','app_pages','position_permissions') then
      execute format('create table public.%I(id uuid primary key default gen_random_uuid())',t);
      execute format('grant all on public.%I to anon, authenticated, service_role',t);
      continue;
    end if;
    execute format('alter table public.%I enable row level security',t);
    execute format('grant all on public.%I to authenticated, service_role',t);
    if t in ('matters','clients') then
      execute format('create policy %I on public.%I for select to authenticated using (true)', 'Allow authenticated users to read '||t,t);
      execute format('create policy %I on public.%I for insert to authenticated with check (true)', 'Allow authenticated users to insert '||t,t);
      execute format('create policy %I on public.%I for update to authenticated using (true) with check (true)', 'Allow authenticated users to update '||t,t);
      execute format('create policy %I on public.%I for delete to authenticated using (true)', 'Allow authenticated users to delete '||t,t);
    else
      execute format('create policy %I on public.%I for select using (auth.uid()=user_id)',t||'_select_own',t);
      execute format('create policy %I on public.%I for insert with check (auth.uid()=user_id)',t||'_insert_own',t);
      execute format('create policy %I on public.%I for update using (auth.uid()=user_id) with check (auth.uid()=user_id)',t||'_update_own',t);
      execute format('create policy %I on public.%I for delete using (auth.uid()=user_id)',t||'_delete_own',t);
    end if;
  end loop;
end $$;
