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

-- ----------------------------------------------------------------------------
-- team_members (app access control) and courts (app lookup). Reconstructed from
-- the testing branch (added out-of-band by a prior agent) so the full SPA can
-- render the firm-staff access check and matter/court lookups against synthetic
-- data only.
-- ----------------------------------------------------------------------------
create table if not exists public.team_members (
  id uuid primary key default gen_random_uuid(),
  first_name text,
  last_name text,
  email text,
  phone text,
  address text,
  city text,
  state text,
  zip text,
  notes text,
  position text,
  page_access jsonb not null default '[]'::jsonb,
  image_data text,
  image_name text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.team_members enable row level security;
drop policy if exists "team members staff select" on public.team_members;
create policy "team members staff select" on public.team_members for select to authenticated using (true);
revoke all on public.team_members from public, anon;
grant select, insert, update, delete on public.team_members to authenticated;
grant all on public.team_members to service_role;

create table if not exists public.courts (
  id uuid primary key default gen_random_uuid(),
  court_name text,
  county text,
  court_phone text,
  court_address text,
  court_coordinator text,
  court_coordinator_email text,
  court_coordinator_phone text,
  court_website text,
  court_docket text,
  created_at timestamptz not null default now()
);
alter table public.courts enable row level security;
drop policy if exists "courts staff select" on public.courts;
create policy "courts staff select" on public.courts for select to authenticated using (true);
revoke all on public.courts from public, anon;
grant select, insert, update, delete on public.courts to authenticated;
grant all on public.courts to service_role;

-- ----------------------------------------------------------------------------
-- Cloud-save RPC with optimistic concurrency (mio_cloud_state_write_v277).
-- Reproduces the testing-branch correction so the SPA can persist cloud state
-- against case_mio_user_state without the service role. Owner-scoped + versioned.
-- ----------------------------------------------------------------------------
create or replace function public.mio_cloud_state_write_v277(
  p_user_id uuid,
  p_key text,
  p_raw text,
  p_expected_at timestamp with time zone,
  p_expected_exists boolean,
  p_delete boolean,
  p_origin text
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  saved public.case_mio_user_state%rowtype;
  parsed jsonb;
begin
  if auth.uid() is null or auth.uid() is distinct from p_user_id then
    raise exception 'Cloud state belongs to another account' using errcode = '42501';
  end if;
  if p_key is null or p_key = '' or p_expected_exists is null or p_delete is null
      or (not p_delete and p_raw is null) then
    raise exception 'Invalid cloud write' using errcode = '22023';
  end if;
  if p_delete then
    if p_expected_exists then
      delete from public.case_mio_user_state
      where user_id = p_user_id and key = p_key and updated_at = p_expected_at
      returning * into saved;
      if not found then raise exception 'Cloud version conflict' using errcode = 'PT409'; end if;
    else
      if exists (select 1 from public.case_mio_user_state where user_id = p_user_id and key = p_key) then
        raise exception 'Cloud version conflict' using errcode = 'PT409';
      end if;
    end if;
    return jsonb_build_object('key', p_key, 'deleted', true);
  end if;
  begin
    parsed := p_raw::jsonb;
  exception when invalid_text_representation then
    parsed := to_jsonb(p_raw);
  end;
  if p_expected_exists then
    update public.case_mio_user_state set raw_value = p_raw, json_value = parsed,
      origin = p_origin, updated_at = clock_timestamp()
      where user_id = p_user_id and key = p_key and updated_at = p_expected_at
      returning * into saved;
  else
    insert into public.case_mio_user_state(user_id, key, raw_value, json_value, origin, updated_at)
      values (p_user_id, p_key, p_raw, parsed, p_origin, clock_timestamp())
      on conflict (user_id, key) do nothing
      returning * into saved;
  end if;
  if not found then raise exception 'Cloud version conflict' using errcode = 'PT409'; end if;
  return to_jsonb(saved);
end;
$$;
revoke all on function public.mio_cloud_state_write_v277(uuid, text, text, timestamptz, boolean, boolean, text) from public, anon;
grant execute on function public.mio_cloud_state_write_v277(uuid, text, text, timestamptz, boolean, boolean, text) to authenticated, service_role;
