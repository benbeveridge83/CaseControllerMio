begin;

-- Consolidated Paralegal + Court Records migration (5 steps, idempotent).

-- ===== 20261205100000_paralegal_actions_v1.sql =====
-- Paralegal action history (Phase 2). Owner-scoped reads via RLS; writes are
-- performed server-side with the service role (which bypasses RLS).

create table if not exists public.mio_paralegal_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  matter_id text,
  action text not null,
  status text not null default 'pending',
  payload jsonb not null default '{}',
  result jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  error text
);

alter table public.mio_paralegal_actions enable row level security;

drop policy if exists "paralegal actions owner select" on public.mio_paralegal_actions;
create policy "paralegal actions owner select"
  on public.mio_paralegal_actions for select using (auth.uid() = user_id);

create index if not exists mio_paralegal_actions_user_idx on public.mio_paralegal_actions (user_id);
create index if not exists mio_paralegal_actions_created_idx on public.mio_paralegal_actions (created_at desc);

-- Explicit grants (deterministic; independent of default privileges).
revoke all on public.mio_paralegal_actions from public, anon, authenticated;
grant select on public.mio_paralegal_actions to authenticated;
grant all on public.mio_paralegal_actions to service_role;


-- ===== 20261205110000_court_records_v1.sql =====
-- Court Records Agent foundation: portal registry, encrypted credentials, retrieval history.

create table if not exists public.mio_court_portals (
  id uuid primary key default gen_random_uuid(),
  county text not null,
  clerk text not null default 'District Clerk',
  portal_type text not null default 'web',
  base_url text,
  auth_method text not null default 'password',
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (county, clerk)
);
alter table public.mio_court_portals enable row level security;

-- SELECT is restricted to the authenticated role (anonymous is denied).
drop policy if exists "court portals readable by authenticated" on public.mio_court_portals;
create policy "court portals readable by authenticated"
  on public.mio_court_portals for select to authenticated using (true);

-- Normalize any earlier short-name seed rows to canonical names (preserves
-- portal ids and any saved credentials). Guarded so it never collides.
update public.mio_court_portals set county = 'Brazoria County', updated_at = now()
  where county = 'Brazoria'
    and not exists (select 1 from public.mio_court_portals p where p.county = 'Brazoria County');
update public.mio_court_portals set county = 'Harris County', updated_at = now()
  where county = 'Harris'
    and not exists (select 1 from public.mio_court_portals p where p.county = 'Harris County');
update public.mio_court_portals set county = 'Galveston County', updated_at = now()
  where county = 'Galveston'
    and not exists (select 1 from public.mio_court_portals p where p.county = 'Galveston County');

-- Seed the three supported counties (idempotent).
insert into public.mio_court_portals (county, clerk, portal_type, auth_method)
select v.county, v.clerk, v.portal_type, v.auth_method
from (values
  ('Brazoria County', 'District Clerk', 'web', 'password'),
  ('Harris County', 'District Clerk', 'web', 'password'),
  ('Galveston County', 'District Clerk', 'web', 'password')
) as v(county, clerk, portal_type, auth_method)
where not exists (
  select 1 from public.mio_court_portals p where p.county = v.county and p.clerk = v.clerk
);

-- Encrypted credentials: service-role only (no public RLS policies), so the
-- browser and the language model never see them.
create table if not exists public.mio_court_portal_credentials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  portal_id uuid not null references public.mio_court_portals(id) on delete cascade,
  credential_encrypted text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, portal_id)
);
alter table public.mio_court_portal_credentials enable row level security;
revoke all on public.mio_court_portal_credentials from public, anon, authenticated;
grant all on public.mio_court_portal_credentials to service_role;

-- Retrieval history (owner-scoped reads; server writes via service role).
create table if not exists public.mio_court_retrievals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  portal_id uuid,
  matter_id text,
  cause_number text,
  document_key text,
  status text not null default 'pending',
  meta jsonb not null default '{}',
  error text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
alter table public.mio_court_retrievals enable row level security;
drop policy if exists "court retrievals owner select" on public.mio_court_retrievals;
create policy "court retrievals owner select"
  on public.mio_court_retrievals for select using (auth.uid() = user_id);

create index if not exists mio_court_retrievals_user_idx on public.mio_court_retrievals (user_id);
create index if not exists mio_court_retrievals_created_idx on public.mio_court_retrievals (created_at desc);

-- Explicit grants (deterministic; independent of default privileges).
revoke all on public.mio_court_portals from public, anon, authenticated;
grant select on public.mio_court_portals to authenticated;
grant all on public.mio_court_portals to service_role;

revoke all on public.mio_court_retrievals from public, anon, authenticated;
grant select on public.mio_court_retrievals to authenticated;
grant all on public.mio_court_retrievals to service_role;


-- ===== 20261205120000_court_monitoring_v1.sql =====
-- Scheduled court docket monitoring configuration.
-- Service role writes; owner-scoped reads via RLS.
create table if not exists public.mio_court_monitoring (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  matter_id text,
  county text,
  cause_number text,
  frequency text not null default 'daily' check (frequency in ('hourly','daily','weekly','manual')),
  notify boolean not null default true,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists mio_court_monitoring_user_idx on public.mio_court_monitoring (user_id);

alter table public.mio_court_monitoring enable row level security;

drop policy if exists "mio_court_monitoring_read_own" on public.mio_court_monitoring;
create policy "mio_court_monitoring_read_own" on public.mio_court_monitoring
  for select using (auth.uid() = user_id);

drop policy if exists "mio_court_monitoring_insert_own" on public.mio_court_monitoring;
create policy "mio_court_monitoring_insert_own" on public.mio_court_monitoring
  for insert with check (auth.uid() = user_id);

drop policy if exists "mio_court_monitoring_update_own" on public.mio_court_monitoring;
create policy "mio_court_monitoring_update_own" on public.mio_court_monitoring
  for update using (auth.uid() = user_id);

drop policy if exists "mio_court_monitoring_delete_own" on public.mio_court_monitoring;
create policy "mio_court_monitoring_delete_own" on public.mio_court_monitoring
  for delete using (auth.uid() = user_id);

-- Explicit grants (deterministic; independent of default privileges).
revoke all on public.mio_court_monitoring from public, anon, authenticated;
grant select, insert, update, delete on public.mio_court_monitoring to authenticated;
grant all on public.mio_court_monitoring to service_role;


-- ===== 20261205130000_paralegal_authz_v1.sql =====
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


-- ===== 20261205140000_court_documents_v1.sql =====
-- Downloaded court filings (retrieved from a district clerk portal and saved to a
-- matter folder). Distinct from mio_efiling_filing_receipts, which stores e-filing
-- clerk/fee/file-stamped/rejection receipts â€” downloaded pleadings are NOT receipts.
create table if not exists public.mio_court_documents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  matter_id text,
  cause_number text,
  document_key text,
  title text,
  file_name text,
  storage_path text,
  sha256 text,
  source text not null default 'court',
  retrieved_at timestamptz not null default now()
);
create index if not exists mio_court_documents_owner_idx on public.mio_court_documents (owner_id, retrieved_at desc);

alter table public.mio_court_documents enable row level security;
revoke all on public.mio_court_documents from public, anon, authenticated;
grant select on public.mio_court_documents to authenticated;
grant all on public.mio_court_documents to service_role;

drop policy if exists "court documents owner read" on public.mio_court_documents;
create policy "court documents owner read" on public.mio_court_documents
  for select to authenticated
  using (owner_id = (select auth.uid()) and public.is_firm_staff());


commit;
