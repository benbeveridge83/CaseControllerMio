-- Completely isolated PostgreSQL CI fixture, never run against production.
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
grant usage on schema auth to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon;
create table public.matters(id uuid primary key);
insert into public.matters values ('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');
grant select on public.matters to authenticated;
