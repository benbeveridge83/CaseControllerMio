-- Read-only verification for the Tyler e-filing outcome migration.
-- Run as the postgres/service_role AFTER applying
-- 20261128000000_tyler_efiling_outcomes_v1.sql. Every statement is a SELECT or
-- a guarded raise, so it is safe to re-run and never mutates data.

-- 1. Tables exist.
do $$
begin
  if not exists (select 1 from pg_tables where schemaname='public' and tablename='mio_efiling_filing_receipts') then
    raise exception 'mio_efiling_filing_receipts is missing';
  end if;
  if not exists (select 1 from pg_tables where schemaname='public' and tablename='mio_efiling_service_results') then
    raise exception 'mio_efiling_service_results is missing';
  end if;
end $$;

-- 2. Row Level Security must be enabled on both tables.
select tablename, rowsecurity
  from pg_tables
  where schemaname='public'
    and tablename in ('mio_efiling_filing_receipts','mio_efiling_service_results')
  order by tablename;

-- 3. Authenticated reads must be owner-scoped: each table needs exactly one
--    SELECT policy whose qualifier is owner_id = auth.uid().
select tablename, policyname, cmd, qual
  from pg_policies
  where schemaname='public'
    and tablename in ('mio_efiling_filing_receipts','mio_efiling_service_results')
  order by tablename, policyname;

-- 4. No PUBLIC/anon/authenticated write grants must exist on either table.
select grantee, table_name, privilege_type
  from information_schema.role_table_grants
  where table_schema='public'
    and table_name in ('mio_efiling_filing_receipts','mio_efiling_service_results')
    and grantee in ('PUBLIC','anon','authenticated')
  order by table_name, privilege_type;
