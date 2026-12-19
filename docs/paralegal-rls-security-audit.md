# Paralegal — Production RLS Security Audit (pre-existing, not applied)

## Scope

A read-only schema inspection flagged **four tables in `public` with Row Level
Security disabled**, which are fully exposed to the `anon` and `authenticated`
roles (anyone with the anon key can read or modify every row):

- `public.organizations`
- `public.positions`
- `public.app_pages`
- `public.position_permissions`

These tables are **not** defined in this repository's `supabase/migrations/`
directory, so their column structure, existing grants, and application access
requirements could not be determined without accessing the production database
(which is prohibited for this workstream).

## Risk

With RLS disabled, Supabase client libraries using the anon/publishable key can
read and write these tables with no row-level policy. If any of these tables hold
sensitive data (organization structure, roles, page permissions), this is a
privilege-escalation and data-exposure risk.

## Proposed remediation (review before applying — do NOT auto-apply)

```sql
-- Enable RLS; this blocks all access until explicit policies are added.
ALTER TABLE public.organizations          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.positions              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_pages              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.position_permissions   ENABLE ROW LEVEL SECURITY;
```

After enabling RLS, define explicit policies based on each table's actual columns
and access model. A safe starting pattern for staff-only access (mirroring the
Paralegal `is_firm_staff()` gate):

```sql
-- Example only — confirm the columns/roles first.
CREATE POLICY "staff select" ON public.organizations
  FOR SELECT TO authenticated USING (public.is_firm_staff());
-- …repeat per table and per operation (SELECT/INSERT/UPDATE/DELETE) as needed.
```

## Required follow-up (blocked on production access)

1. On a non-production copy, run:
   `SELECT * FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('organizations','positions','app_pages','position_permissions');`
   and review `\dp` grants and any application queries touching these tables.
2. Determine which roles (anon vs authenticated vs service_role) each table
   actually needs, and add minimal, scoped policies.
3. Apply and verify on the isolated `paralegal-testing` branch before any
   production change.

**No changes have been applied.**
