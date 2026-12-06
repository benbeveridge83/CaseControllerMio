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
