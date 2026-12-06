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
