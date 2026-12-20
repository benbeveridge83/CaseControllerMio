create table public.mio_research_history (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  matter_id uuid references public.matters(id) on delete set null,
  created_at timestamptz not null default now(),
  question text not null check (length(question) between 1 and 5000),
  keywords text not null default '' check (length(keywords) <= 320),
  draft boolean not null default false,
  result jsonb not null check (jsonb_typeof(result) = 'object' and result ? 'text' and result ? 'sources')
);

create index mio_research_history_owner_date_idx
  on public.mio_research_history (owner_id, created_at desc, id desc);
create index mio_research_history_matter_date_idx
  on public.mio_research_history (matter_id, owner_id, created_at desc, id desc)
  where matter_id is not null;

alter table public.mio_research_history enable row level security;
revoke all on public.mio_research_history from public, anon, authenticated;
grant select, insert (matter_id, question, keywords, draft, result), update (matter_id)
  on public.mio_research_history to authenticated;

create policy mio_research_history_read_own on public.mio_research_history
  for select to authenticated using (owner_id = (select auth.uid()));
create policy mio_research_history_insert_own on public.mio_research_history
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy mio_research_history_link_own on public.mio_research_history
  for update to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
