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

create or replace function public.mio_cloud_state_read_startup_chunks_v1(p_user_id uuid, p_keys text[], p_offset integer, p_chunk_chars integer)
 returns table(key text, raw_value text, updated_at timestamptz, chunk_offset integer, next_offset integer, total_chars integer, complete boolean)
 language plpgsql stable set search_path = ''
as $function$
declare
  key_count integer := cardinality(p_keys);
  chunk_limit integer;
begin
  if auth.uid() is null or auth.uid() is distinct from p_user_id then
    raise exception 'Sign in to the same account before loading its workspace.' using errcode = '42501';
  end if;
  if key_count is null or key_count not between 1 and 32
      or p_offset is null or p_offset < 0 or p_offset > 2147483646
      or p_chunk_chars is null or p_chunk_chars < 1
      or exists (select 1 from unnest(p_keys) k where k is null or length(k) not between 1 and 500)
      or (select count(distinct k) from unnest(p_keys) k) <> key_count then
    raise exception 'Invalid startup read bounds.' using errcode = '22023';
  end if;
  chunk_limit := least(p_chunk_chars, 524288 / key_count);
  return query
  with source as materialized (
    select s.key, s.updated_at,
      coalesce(s.raw_value, case when jsonb_typeof(s.json_value) = 'string' then s.json_value #>> '{}' else s.json_value::text end, 'null') as text_value
    from public.case_mio_user_state s
    where s.user_id = p_user_id and s.key = any(p_keys) and s.key <> '__mio_live_state_snapshot__'
  ), fragments as (
    select s.key, s.updated_at, char_length(s.text_value) as full_length,
      substring(s.text_value from p_offset + 1 for chunk_limit) as fragment
    from source s
  )
  select f.key, f.fragment, f.updated_at, p_offset,
    p_offset + char_length(f.fragment), f.full_length,
    p_offset + char_length(f.fragment) = f.full_length
  from fragments f
  order by f.key;
end;
$function$;

create or replace function public.mio_cloud_state_read_chunks_v297(p_user_id uuid, p_keys text[], p_offset integer default 0, p_chunk_chars integer default 65536)
 returns table(key text, raw_value text, updated_at timestamptz, chunk_offset integer, next_offset integer, total_chars integer, complete boolean)
 language plpgsql stable set search_path = ''
as $function$
declare n integer; chunk_limit integer;
begin
if auth.uid() is null or auth.uid() is distinct from p_user_id then raise exception 'Sign in to the same account before loading its workspace.' using errcode='42501'; end if;
n:=cardinality(p_keys);
if n is null or n<1 or n>4 or p_offset is null or p_offset<0 or p_chunk_chars is null or p_chunk_chars<1 then raise exception 'Invalid cloud read bounds.' using errcode='22023'; end if;
if exists(select 1 from unnest(p_keys) k where k is null or length(k)=0 or length(k)>500) or (select count(distinct k) from unnest(p_keys) k)<>n then raise exception 'Invalid cloud read keys.' using errcode='22023'; end if;
chunk_limit:=least(p_chunk_chars,262144/n);
return query with source as materialized(select s.key,s.updated_at,coalesce(s.raw_value,case when jsonb_typeof(s.json_value)='string' then s.json_value #>> '{}' else s.json_value::text end,'null') as text_value from public.case_mio_user_state s where s.user_id=p_user_id and s.key=any(p_keys) and s.key<>'__mio_live_state_snapshot__'), fragments as(select s.key,s.updated_at,char_length(s.text_value) as full_length,substring(s.text_value from p_offset+1 for chunk_limit) as fragment from source s) select f.key,f.fragment,f.updated_at,p_offset,p_offset+char_length(f.fragment),f.full_length,p_offset+char_length(f.fragment)=f.full_length from fragments f order by f.key;
end; $function$;

revoke all on function public.mio_cloud_state_read_startup_chunks_v1(uuid, text[], integer, integer) from public, anon;
grant execute on function public.mio_cloud_state_read_startup_chunks_v1(uuid, text[], integer, integer) to authenticated, service_role;
revoke all on function public.mio_cloud_state_read_chunks_v297(uuid, text[], integer, integer) from public, anon;
grant execute on function public.mio_cloud_state_read_chunks_v297(uuid, text[], integer, integer) to authenticated, service_role;


-- Startup compatibility tables (empty; present so the SPA's startup reads do not 404).

create table if not exists public.setting_options (
  id uuid primary key default gen_random_uuid(),
  category text,
  name text,
  label text,
  value jsonb,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  default_pages jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.document_ai_tag_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  tag_id text not null,
  rule_text text not null,
  applies_parent_tags boolean default true,
  confidence_threshold numeric default 0.75,
  is_active boolean default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.document_field_definitions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  label text not null,
  field_key text not null,
  field_type text not null,
  allow_multiple boolean default false,
  is_searchable boolean default true,
  creates_timeline_event boolean default false,
  creates_calendar_event boolean default false,
  is_active boolean default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.document_field_tag_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  field_key text not null,
  tag_id text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  matter_id uuid,
  title text not null,
  description text,
  assign_date date not null default current_date,
  task_category text,
  task_subcategory text,
  status text not null default 'open',
  status_changed_at timestamptz default now(),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  due_date date,
  priority text not null default 'Normal'
);

create table if not exists public.task_assignments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null,
  team_member_id uuid,
  assigned_to_email text,
  created_at timestamptz not null default now()
);

create table if not exists public.task_comments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null,
  user_id uuid,
  comment text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.task_files (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null,
  file_name text not null,
  file_type text,
  file_size integer,
  file_data text,
  created_at timestamptz not null default now()
);

create table if not exists public.task_views (
  task_id uuid not null,
  team_member_id uuid not null,
  last_opened_at timestamptz default now(),
  primary key (task_id, team_member_id)
);

do $$
declare t text;
begin
  foreach t in array array['setting_options','document_ai_tag_rules','document_field_definitions','document_field_tag_rules','tasks','task_assignments','task_comments','task_files','task_views']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

