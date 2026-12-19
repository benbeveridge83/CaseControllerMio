-- Paralegal persistent assignments, matter-specific subtasks, and proposed
-- billing activities (Phase 3). Owner-scoped reads via RLS (staff-only, mirroring
-- mio_paralegal_actions); writes are server-side with the service role.

create table if not exists public.mio_paralegal_assignments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  instruction text not null,
  status text not null default 'running',
  matter_ids text[] not null default '{}',
  parent_id uuid references public.mio_paralegal_assignments(id) on delete cascade,
  completion_summary text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create table if not exists public.mio_paralegal_assignment_items (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.mio_paralegal_assignments(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  matter_id text,
  description text not null,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table if not exists public.mio_paralegal_billing_activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  matter_id text,
  assignment_id uuid references public.mio_paralegal_assignments(id) on delete set null,
  item_id uuid references public.mio_paralegal_assignment_items(id) on delete set null,
  activity_date timestamptz not null default now(),
  description text not null,
  ai_duration_ms integer not null default 0,
  suggested_duration_ms integer not null default 0,
  duration_basis text,
  review_duration_ms integer,
  classification text,
  references jsonb not null default '[]',
  review_status text not null default 'proposed',
  reviewing_user_id uuid,
  approved_duration_ms integer,
  billing_entry_id text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

alter table public.mio_paralegal_assignments enable row level security;
alter table public.mio_paralegal_assignment_items enable row level security;
alter table public.mio_paralegal_billing_activities enable row level security;

drop policy if exists "paralegal assignments owner select" on public.mio_paralegal_assignments;
create policy "paralegal assignments owner select"
  on public.mio_paralegal_assignments for select
  using (auth.uid() = user_id and public.is_firm_staff());

drop policy if exists "paralegal assignment items owner select" on public.mio_paralegal_assignment_items;
create policy "paralegal assignment items owner select"
  on public.mio_paralegal_assignment_items for select
  using (auth.uid() = user_id and public.is_firm_staff());

drop policy if exists "paralegal billing activities owner select" on public.mio_paralegal_billing_activities;
create policy "paralegal billing activities owner select"
  on public.mio_paralegal_billing_activities for select
  using (auth.uid() = user_id and public.is_firm_staff());

revoke all on public.mio_paralegal_assignments from public, anon, authenticated;
revoke all on public.mio_paralegal_assignment_items from public, anon, authenticated;
revoke all on public.mio_paralegal_billing_activities from public, anon, authenticated;
grant select on public.mio_paralegal_assignments to authenticated;
grant select on public.mio_paralegal_assignment_items to authenticated;
grant select on public.mio_paralegal_billing_activities to authenticated;
grant all on public.mio_paralegal_assignments to service_role;
grant all on public.mio_paralegal_assignment_items to service_role;
grant all on public.mio_paralegal_billing_activities to service_role;

create index if not exists mio_paralegal_assignments_user_idx on public.mio_paralegal_assignments (user_id, created_at desc);
create index if not exists mio_paralegal_items_assignment_idx on public.mio_paralegal_assignment_items (assignment_id);
create index if not exists mio_paralegal_items_matter_idx on public.mio_paralegal_assignment_items (matter_id);
create index if not exists mio_paralegal_billing_user_idx on public.mio_paralegal_billing_activities (user_id, review_status, created_at desc);
create index if not exists mio_paralegal_billing_matter_idx on public.mio_paralegal_billing_activities (matter_id);
