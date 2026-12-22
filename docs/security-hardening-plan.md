# Security Hardening — Migration & Rollback Plan

This covers: (1) the four RLS-disabled tables, (2) explicit firm-wide grants,
(3) service-role API enforcement, (4) staging verification, and (5) rollback.

## 1. Four production tables with RLS disabled

Tables: `organizations`, `positions`, `app_pages`, `position_permissions` — an
empty, not-yet-used RBAC/positions hierarchy with full grants to `anon`/
`authenticated`.

**Prepared migration (for your approval — NOT auto-applied):**
`supabase/migrations/20261223030000_rbac_tables_rls.sql`

It enables RLS, revokes `anon`/`public`, grants SELECT to `authenticated` behind
`is_firm_staff()`, and keeps `service_role` full access. Because the tables are
empty and unused by the app, this is low-risk. **Review the policy names/grants
before running.**

## 2. Explicit firm-wide grants (replaces email-domain backfill)

**Prepared migration (REVIEW the list):**
`supabase/migrations/20261223030100_firm_wide_grants_explicit.sql`

It deletes every `'*'` grant, then re-grants `'*'` from an explicit `admins`
array of emails. **Edit that array to your exact firm-wide staff before running.**
The department-restricted colleague must NOT appear in it.

## 3. Service-role API enforcement

Service role bypasses RLS, so the application layer must enforce scope too. The
central gate is now `lib/paralegal/matterAccess.js`:

- `assertMatterAccess(db, matterId, user)` now loads the matter's `department` /
  `matter_department(matter_type)` and the user's membership scope, and rejects
  cross-department access. This covers the AI Paralegal, court records, party
  writes, monitoring, and recordings — every path that calls `assertMatterAccess`.
- `assertFirmWideAccess(db, user)` gates firm-wide (accounting) operations.
- `departmentScopeForUser(db, userId)` loads scope; it fails **open to `['*']`**
  only when the membership table does not yet exist (pre-migration bridge), and
  **fails closed (denied)** on any other error.

Still relying on existing gating (not re-wired here): Clio accounting uses the
user's own Clio OAuth token + the finance-admin allowlist; email/OneDrive use the
user's delegated Microsoft token. If a PI-restricted user is never granted a Clio
or shared-mailbox token, those surfaces are already isolated. Wire `assertFirmWideAccess`
into those routes as a follow-up if you want defense-in-depth at the API layer too.

## 4. Migration order

Run in this order, in a staging DB first:

1. `20261222000000_recordings_v1.sql`
2. `20261223000000_recordings_departments_v1.sql`
3. `20261223010000_recordings_department_matters_rls.sql`
4. `20261223020000_recordings_deny_default_authz.sql`
5. `20261223030000_rbac_tables_rls.sql`  ← approval required
6. `20261223030100_firm_wide_grants_explicit.sql`  ← edit the admin list
7. `verify_department_rls.sql`, `verify_deny_default_rls.sql`, and
   `supabase/testing/04_department_rbac_staging_test.sql` (4-account staging test)

Deploy code AFTER step 4 (so the membership table exists and the `'*'` backfill
has run). Step 4's backfill is superseded by step 6's explicit list — run step 6
after step 4 so the final firm-wide set is exactly your reviewed list.

## 5. Rollback

- Code: revert to the previous commit. Because `departmentScopeForUser` fails open
  to `['*']` when the membership table is missing, reverting the code is safe even
  if the table remains.
- Data/schema: the migrations are additive (new columns, new table, policy
  `drop`/`create`). To roll back access: delete rows from `mio_department_memberships`,
  or drop the RLS policies created by step 3/4 and restore the prior `Allow
  authenticated users to read matters/clients` policies. The four-table migration
  (step 5) can be reversed by `alter table … disable row level security` and
  re-granting the prior roles.
- No destructive statements: nothing deletes matters, recordings, billing, or
  documents.

## 6. Verification performed now (synthetic + logic)

- JS: `node --test tests/recordings-*.test.mjs tests/paralegal-agent.test.mjs` → 69 pass.
- Build: `vite build` succeeds.
- Postgres logic: deny-by-default boolean + `matter_department` expressions
  evaluated against live Postgres → correct (empty scope denied; PI sees PI, not
  Family Law; firm-wide sees all).

## 7. Do not deploy until

- You review/approve `20261223030000` and the explicit admin list in
  `20261223030100`.
- The 4-account staging test passes against a staging DB.
- The remaining API-surface gating (Clio/email/OneDrive) is either accepted as
  token-gated or wired with `assertFirmWideAccess`.
