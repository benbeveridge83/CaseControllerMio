-- ============================================================================
-- Mio Paralegal — minimal foundational schema for the ISOLATED testing branch.
-- Project ref: gcsqcaxmcayhbtacdnmz (paralegal-testing)
--
-- Creates ONLY the tables the Paralegal agent references, with synthetic-safe
-- definitions. This is NOT a copy of production schemas or data — columns are
-- reconstructed from the application's access patterns, not from client records.
-- auth.users is Supabase-managed and already exists.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- Clients and matters (minimal, inferred from the application's access pattern).
-- ----------------------------------------------------------------------------
create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  name text,
  email text,
  created_at timestamptz not null default now()
);

create table if not exists public.matters (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.clients(id),
  name text,
  case_number text,
  extra_info jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- Calendar events (fields referenced by api/paralegal.js calendarActions).
-- ----------------------------------------------------------------------------
create table if not exists public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  title text not null,
  start_date text,
  end_date text,
  start_time text,
  end_time text,
  matter_id text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- Billing entries and rates (reconstructed from billingEntryToRelationalRow and
-- saveBillingRateToRelational in App.jsx). These mirror the established write path.
-- ----------------------------------------------------------------------------
create table if not exists public.mio_billing_entries (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  matter_id text,
  client_id text,
  task_id text,
  user_member_id text,
  entry_date date,
  description text,
  matter_status text,
  matter_step text,
  billing_time numeric,
  rate numeric,
  amount numeric,
  do_not_bill boolean not null default false,
  private_note text,
  payload jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists public.mio_billing_rates (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  scope text not null default 'default',
  matter_id text,
  user_member_id text,
  rate numeric,
  payload jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- ----------------------------------------------------------------------------
-- RLS + grants for the foundational tables (self-contained, no dependency on
-- is_firm_staff(), which is created later in the Paralegal authz migration).
-- ----------------------------------------------------------------------------
alter table public.clients enable row level security;
alter table public.matters enable row level security;
alter table public.calendar_events enable row level security;
alter table public.mio_billing_entries enable row level security;
alter table public.mio_billing_rates enable row level security;

drop policy if exists "clients staff select" on public.clients;
create policy "clients staff select" on public.clients for select to authenticated using (true);
drop policy if exists "matters staff select" on public.matters;
create policy "matters staff select" on public.matters for select to authenticated using (true);
drop policy if exists "calendar events owner select" on public.calendar_events;
create policy "calendar events owner select" on public.calendar_events for select to authenticated using (auth.uid() = user_id);
drop policy if exists "billing entries owner select" on public.mio_billing_entries;
create policy "billing entries owner select" on public.mio_billing_entries for select to authenticated using (auth.uid() = user_id);
drop policy if exists "billing rates owner select" on public.mio_billing_rates;
create policy "billing rates owner select" on public.mio_billing_rates for select to authenticated using (auth.uid() = user_id);

revoke all on public.clients, public.matters, public.calendar_events, public.mio_billing_entries, public.mio_billing_rates from public, anon;
grant select on public.clients, public.matters, public.calendar_events, public.mio_billing_entries, public.mio_billing_rates to authenticated;
grant all on public.clients, public.matters, public.calendar_events, public.mio_billing_entries, public.mio_billing_rates to service_role;

create index if not exists matters_client_idx on public.matters (client_id);
create index if not exists calendar_events_matter_idx on public.calendar_events (matter_id);
create index if not exists mio_billing_entries_matter_idx on public.mio_billing_entries (matter_id, entry_date desc);

-- ----------------------------------------------------------------------------
-- Cloud user state (case_mio_user_state) — the app reads this on startup to
-- restore cloud settings; without it the SPA blocks on "Cloud data could not be
-- loaded". Minimal owner-scoped RLS for the synthetic testing account.
-- ----------------------------------------------------------------------------
create table if not exists public.case_mio_user_state (
  user_id uuid not null references auth.users(id) on delete cascade,
  key text not null,
  raw_value text,
  json_value jsonb,
  origin text,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.case_mio_user_state enable row level security;
drop policy if exists "case_mio_user_state owner select" on public.case_mio_user_state;
create policy "case_mio_user_state owner select" on public.case_mio_user_state for select to authenticated using (auth.uid() = user_id);
drop policy if exists "case_mio_user_state owner insert" on public.case_mio_user_state;
create policy "case_mio_user_state owner insert" on public.case_mio_user_state for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "case_mio_user_state owner update" on public.case_mio_user_state;
create policy "case_mio_user_state owner update" on public.case_mio_user_state for update to authenticated using (auth.uid() = user_id);
revoke all on public.case_mio_user_state from public, anon;
grant all on public.case_mio_user_state to authenticated, service_role;
