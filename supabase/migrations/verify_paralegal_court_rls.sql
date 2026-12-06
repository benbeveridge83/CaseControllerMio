-- =====================================================================
-- Independent verification for the Paralegal + Court Records schema.
-- Run AFTER applying the consolidated migration. Every check must read PASS.
--
-- Correctly distinguishes PostgreSQL's PUBLIC pseudo-role from ordinary
-- database roles: PUBLIC grants are detected via information_schema.table_privileges
-- (grantee = 'PUBLIC'), never by passing the PUBLIC pseudo-role to has_table_privilege.
-- =====================================================================

-- A) Portal registry SELECT policy is staff-only (authenticated role + staff gate).
select 'A: portal SELECT -> staff-only' as check,
  case when exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'mio_court_portals'
      and roles @> array['authenticated']::name[]
      and not roles @> array['anon']::name[]
      and qual::text like '%is_firm_staff%'
  ) then 'PASS' else 'FAIL' end as result;

-- B) Credentials: RLS enabled + zero policies (service-role only).
select 'B: credentials RLS enabled' as check,
  case when (select relrowsecurity from pg_class where oid = 'public.mio_court_portal_credentials'::regclass)
    then 'PASS' else 'FAIL' end as result;

select 'B: credentials has no RLS policies' as check,
  case when (select count(*) from pg_policies where schemaname = 'public' and tablename = 'mio_court_portal_credentials') = 0
    then 'PASS' else 'FAIL' end as result;

-- C) Credentials: no PUBLIC grant (checked via the privileges view).
select 'C: credentials - no PUBLIC grant' as check,
  case when exists (
    select 1 from information_schema.table_privileges
    where table_schema = 'public' and table_name = 'mio_court_portal_credentials' and grantee = 'PUBLIC'
  ) then 'FAIL' else 'PASS' end as result;

-- D) Credentials: no anon/authenticated grants.
select 'D: credentials - no anon/authenticated grants' as check,
  case when exists (
    select 1 from information_schema.role_table_grants
    where table_schema = 'public' and table_name = 'mio_court_portal_credentials'
      and grantee in ('anon','authenticated')
  ) then 'FAIL' else 'PASS' end as result;

-- E) Credentials: service_role retains INSERT (what the credential store uses).
select 'E: credentials - service_role can insert' as check,
  case when has_table_privilege('service_role','public.mio_court_portal_credentials','INSERT')
    then 'PASS' else 'FAIL' end as result;

-- F) Effective access on portals (authenticated vs anon).
select 'F: portals - authenticated can select' as check,
  case when has_table_privilege('authenticated','public.mio_court_portals','SELECT') then 'PASS' else 'FAIL' end as result;
select 'F: portals - anon cannot select' as check,
  case when has_table_privilege('anon','public.mio_court_portals','SELECT') then 'FAIL' else 'PASS' end as result;

-- G) No PUBLIC grants on ANY mio_% table.
select 'G: no PUBLIC grants on any mio_% table' as check,
  case when exists (
    select 1 from information_schema.table_privileges
    where table_schema = 'public' and table_name like 'mio_%' and grantee = 'PUBLIC'
  ) then 'FAIL' else 'PASS' end as result;

-- H) Every non-portal, non-credential mio policy uses auth.uid() = user_id in
--    both USING and WITH CHECK (owner-scoped).
select 'H: all owner-scoped policies use auth.uid() = user_id' as check,
  case when exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename like 'mio_%'
      and tablename not in ('mio_court_portals','mio_court_portal_credentials')
      and (
        (qual is not null and qual::text not like '%auth.uid() = user_id%')
        or (with_check is not null and with_check::text not like '%auth.uid() = user_id%')
      )
  ) then 'FAIL' else 'PASS' end as result;

-- I) Seeded portals: exactly 3 canonical names, no short names.
select 'I: 3 canonical portals, no short names' as check,
  case when (select count(*) from public.mio_court_portals) = 3
       and not exists (select 1 from public.mio_court_portals where county in ('Brazoria','Harris','Galveston'))
    then 'PASS' else 'FAIL' end as result;

-- J) Policy inventory (for manual review).
select tablename, policyname, cmd, roles::text as roles,
       coalesce(qual::text,'') as using_expr,
       coalesce(with_check::text,'') as with_check_expr
from pg_policies
where schemaname = 'public' and tablename like 'mio_%'
order by tablename, cmd;

-- K) Credentials ACL (expect only service_role + owner; nothing for anon/authenticated/public).
select grantee, privilege_type
from information_schema.table_privileges
where table_schema = 'public' and table_name = 'mio_court_portal_credentials'
order by grantee, privilege_type;

-- ===== Final state after the authorization-hardening migration =====

-- L) Staff gate function exists.
select 'L: is_firm_staff function exists' as check,
  case when exists (select 1 from pg_proc where proname = 'is_firm_staff') then 'PASS' else 'FAIL' end as result;

-- M) Owner-scoped tables are staff-gated (is_firm_staff in the qualifier).
select 'M: owner-scoped policies are staff-gated' as check,
  case when (
    select count(*) from pg_policies
    where schemaname='public' and tablename in ('mio_paralegal_actions','mio_court_retrievals')
      and qual::text like '%is_firm_staff%'
  ) = 2 then 'PASS' else 'FAIL' end as result;

-- N) Docket monitoring is service-role only (no policies, no authenticated grants).
select 'N: monitoring has no policies' as check,
  case when (select count(*) from pg_policies where schemaname='public' and tablename='mio_court_monitoring')=0
    then 'PASS' else 'FAIL' end as result;

select 'N: monitoring not granted to anon/authenticated/public' as check,
  case when exists (
    select 1 from information_schema.role_table_grants
    where table_schema='public' and table_name='mio_court_monitoring'
      and grantee in ('anon','authenticated','public')
  ) then 'FAIL' else 'PASS' end as result;
