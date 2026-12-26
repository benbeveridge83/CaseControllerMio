create table public.mio_project_boards (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  revision uuid not null,
  projects jsonb not null check (jsonb_typeof(projects)='array' and jsonb_array_length(projects)>0 and octet_length(projects::text)<=1048576)
);
alter table public.mio_project_boards enable row level security;
revoke all on public.mio_project_boards from public, anon, authenticated;
grant select, insert, update(projects,revision) on public.mio_project_boards to authenticated;
create policy own_board on public.mio_project_boards for all to authenticated
using (owner_id=(select auth.uid())) with check (owner_id=(select auth.uid()));
