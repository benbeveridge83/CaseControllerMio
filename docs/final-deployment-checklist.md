# Final Deployment Checklist — Department-Scoped Access Control

Nothing here is deployed. Complete these in order. Items marked ⚠️ need your action
or approval.

## 0. Approval
- [ ] ⚠️ Approve the four-table RLS migration `20261223030000_rbac_tables_rls.sql`.
- [ ] ⚠️ Approve the user list in `docs/user-permissions-proposal.md` and the explicit
  firm-wide list in `20261223030100_firm_wide_grants_explicit.sql`.
- [ ] ⚠️ Decide the colleague's staff-gate fix (allowlist or firm email) so
  `scott.wedge@ymail.com` can be PI-restricted.

## 1. Establish a non-production Supabase testing environment
These Supabase MCP tools can run SQL but not create branches (branch API requires
higher privileges). Create the staging environment yourself:

Option A — Supabase dashboard: Project → Branches → Create branch (e.g. `staging`).
Option B — CLI:
```
supabase login
supabase link --project-ref vnnkxqpyndidnjbrbywz
supabase branches create staging
```

Then apply the migrations to the staging branch in this order:
```
supabase db push  # or run each file in the SQL editor
```
1. `20261222000000_recordings_v1.sql`
2. `20261223000000_recordings_departments_v1.sql`
3. `20261223010000_recordings_department_matters_rls.sql`
4. `20261223020000_recordings_deny_default_authz.sql`
5. `20261223030000_rbac_tables_rls.sql`
6. `20261223030100_firm_wide_grants_explicit.sql`  (edit the admin list first)

## 2. Run the four-account security tests (staging)
```
# SQL editor on the staging branch:
supabase/testing/04_department_rbac_staging_test.sql   # owner / pi / fam / denied
supabase/migrations/verify_department_rls.sql
supabase/migrations/verify_deny_default_rls.sql
```
Expected: `owner` sees all; `pi` sees personal_injury only; `fam` sees family_law
only; `denied` sees nothing; none of the restricted accounts read accounting.

## 3. Verify existing firm functionality (staging)
- [ ] Sign in as `ben@` (firm-wide) and confirm: matters, recordings, email,
  OneDrive, Clio/billing, AI Paralegal all still work.
- [ ] Sign in as the PI-restricted colleague and confirm: PI matters + recordings
  work; Family Law matters/recordings/email/OneDrive/accounting are denied; the
  global search and AI Paralegal never surface Family Law content.

## 4. What changed in this pass (code)
- `lib/paralegal/matterAccess.js` — `assertMatterAccess` enforces department scope;
  `requireFirmWideForUser` + `assertFirmWideAccess` gate firm-wide resources;
  `departmentScopeForUser` now **fails closed** (no pre-migration fail-open).
- `api/clio.js`, `api/email/dashboard.js`, `api/microsoft.js` — firm-wide gate added.
- `lib/paralegal/context.js` — OneDrive tools gated firm-wide; recording scope
  fails closed.
- Deny-by-default access model (prior pass) — `'*'` = firm-wide, department = that
  department, no rows = denied.

## 5. Deploy order (production)
1. Apply migrations 1–6 (DB first, so the membership table + `'*'` grants exist).
2. Deploy the code (Vercel). Because scope fails closed, deploying code before the
   migration would deny everyone — so migrate first.
3. Confirm `ben@` can still do everything; grant the colleague `personal_injury`.

## 6. Rollback
- Code: redeploy the previous commit. (Fail-closed means a code-only rollback is
  safe.)
- Data: delete rows from `mio_department_memberships`; the four-table migration
  can be reversed with `alter table … disable row level security` + re-granting.

## 7. Go / no-go
- [ ] All four-account tests green in staging.
- [ ] `ben@` full functionality verified in staging.
- [ ] PI colleague isolation verified in staging.
- [ ] ⚠️ You approve the user list + the four-table RLS + the colleague staff-gate fix.
- [ ] Deploy DB migrations, then code, then verify again.

## 8. PLAUD worker (Railway) + strict-mode sync

- [ ] Deploy `worker/plaud-worker/` to Railway (Dockerfile + `railway.json`),
      attach the `/root/.plaud` volume, set `PLAUD_WORKER_SECRET`, generate a domain.
      See `docs/plaud-worker.md`.
- [ ] Authorize once: `railway shell` → `plaud login` → approve in browser.
- [ ] Set Vercel `PLAUD_WORKER_URL` + `PLAUD_WORKER_SECRET`.
- [ ] ⚠️ Confirm strict mode: in production a provider is **real or disabled, never
      mock** (`lib/recordings/providerMode.js`). The cron blocks any mock-in-strict
      sync; `syncService` aborts if a real provider's health check is disconnected.
- [ ] Test with exactly one non-confidential PLAUD recording in Preview before
      enabling Production env vars + cron.

## 9. Go / no-go (PLAUD live)
- [ ] Railway worker deployed + `plaud login` completed.
- [ ] Preview sync imports exactly the one test recording (no synthetic fixtures).
- [ ] ⚠️ You approve enabling Production PLAUD env vars + cron.
