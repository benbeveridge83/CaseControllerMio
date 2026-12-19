-- Verification procedure for the paralegal-testing branch.
-- Run after applying, in order:
--   20261205100000_paralegal_actions_v1.sql
--   20261205110000_court_records_v1.sql
--   20261205120000_court_monitoring_v1.sql
--   20261205130000_paralegal_authz_v1.sql
--   20261205140000_court_documents_v1.sql
--   20261219000000_paralegal_assignments_billing_v1.sql
--   20261219010000_paralegal_followup_billing_v1.sql
-- Each assertion should return zero rows. A non-zero result means a migration is
-- missing or out of order.

-- 1. All Paralegal tables exist.
select 'missing mio_paralegal_actions' as check
where not exists (select 1 from information_schema.tables where table_schema='public' and table_name='mio_paralegal_actions')
union all
select 'missing mio_paralegal_assignments'
where not exists (select 1 from information_schema.tables where table_schema='public' and table_name='mio_paralegal_assignments')
union all
select 'missing mio_paralegal_assignment_items'
where not exists (select 1 from information_schema.tables where table_schema='public' and table_name='mio_paralegal_assignment_items')
union all
select 'missing mio_paralegal_billing_activities'
where not exists (select 1 from information_schema.tables where table_schema='public' and table_name='mio_paralegal_billing_activities');

-- 2. is_firm_staff() gate exists (migration 4 dependency for 6/7).
select 'missing is_firm_staff()' as check
where not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='is_firm_staff');

-- 3. Follow-up columns exist on assignments (migration 7).
select 'missing mio_paralegal_assignments.awaiting' as check
where not exists (select 1 from information_schema.columns where table_schema='public' and table_name='mio_paralegal_assignments' and column_name='awaiting')
union all
select 'missing mio_paralegal_assignments.follow_up_date'
where not exists (select 1 from information_schema.columns where table_schema='public' and table_name='mio_paralegal_assignments' and column_name='follow_up_date')
union all
select 'missing mio_paralegal_assignments.next_action'
where not exists (select 1 from information_schema.columns where table_schema='public' and table_name='mio_paralegal_assignments' and column_name='next_action')
union all
select 'missing mio_paralegal_billing_activities.suggestion_basis'
where not exists (select 1 from information_schema.columns where table_schema='public' and table_name='mio_paralegal_billing_activities' and column_name='suggestion_basis');

-- 4. RLS is enabled on all Paralegal tables.
select 'rls disabled mio_paralegal_actions' as check
where not exists (select 1 from pg_tables where schemaname='public' and tablename='mio_paralegal_actions' and rowsecurity=true)
union all
select 'rls disabled mio_paralegal_assignments'
where not exists (select 1 from pg_tables where schemaname='public' and tablename='mio_paralegal_assignments' and rowsecurity=true)
union all
select 'rls disabled mio_paralegal_assignment_items'
where not exists (select 1 from pg_tables where schemaname='public' and tablename='mio_paralegal_assignment_items' and rowsecurity=true)
union all
select 'rls disabled mio_paralegal_billing_activities'
where not exists (select 1 from pg_tables where schemaname='public' and tablename='mio_paralegal_billing_activities' and rowsecurity=true);
