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
