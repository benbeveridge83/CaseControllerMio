-- Matter E-Filing Profile persistence. Additive and fail-closed.
-- A matter profile holds per-matter e-filing defaults (real Tyler identifiers for
-- court, case, parties, attorney, service recipients, filing mode and payment
-- account) so a user configures them once and reuses them on subsequent filings.
-- Firm defaults hold the firm-wide base that matter profiles override. No live
-- Tyler submission is enabled by this migration.
create table if not exists public.mio_efiling_matter_profiles (
  owner_id uuid not null references auth.users(id) on delete cascade,
  matter_id text not null check (length(trim(matter_id)) between 1 and 256),
  profile jsonb not null default '{}'::jsonb check (jsonb_typeof(profile) = 'object'),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (owner_id, matter_id)
);

create table if not exists public.mio_efiling_firm_defaults (
  owner_id uuid not null primary key references auth.users(id) on delete cascade,
  defaults jsonb not null default '{}'::jsonb check (jsonb_typeof(defaults) = 'object'),
  updated_at timestamptz not null default clock_timestamp()
);

alter table public.mio_efiling_matter_profiles enable row level security;
alter table public.mio_efiling_firm_defaults enable row level security;

-- Owner-scoped read/write: the browser may read and edit its own profiles only.
create policy mio_efiling_matter_profiles_select on public.mio_efiling_matter_profiles
  for select to authenticated using (owner_id = (select auth.uid()));
create policy mio_efiling_matter_profiles_insert on public.mio_efiling_matter_profiles
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy mio_efiling_matter_profiles_update on public.mio_efiling_matter_profiles
  for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy mio_efiling_matter_profiles_delete on public.mio_efiling_matter_profiles
  for delete to authenticated using (owner_id = (select auth.uid()));

create policy mio_efiling_firm_defaults_select on public.mio_efiling_firm_defaults
  for select to authenticated using (owner_id = (select auth.uid()));
create policy mio_efiling_firm_defaults_insert on public.mio_efiling_firm_defaults
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy mio_efiling_firm_defaults_update on public.mio_efiling_firm_defaults
  for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy mio_efiling_firm_defaults_delete on public.mio_efiling_firm_defaults
  for delete to authenticated using (owner_id = (select auth.uid()));

revoke all on public.mio_efiling_matter_profiles, public.mio_efiling_firm_defaults from public, anon, authenticated;
grant select, insert, update, delete on public.mio_efiling_matter_profiles, public.mio_efiling_firm_defaults to authenticated;
grant select, insert, update, delete on public.mio_efiling_matter_profiles, public.mio_efiling_firm_defaults to service_role;
