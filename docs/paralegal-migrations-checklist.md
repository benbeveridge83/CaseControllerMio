# Paralegal — Consolidated Migration & Configuration Checklist

This documents every database migration and environment variable the Mio AI
Paralegal depends on, in dependency order, so a fresh or isolated branch can be
stood up deterministically.

## Migration order (apply top-to-bottom)

| # | Migration | Creates / Changes | Depends on |
|---|-----------|-------------------|------------|
| 1 | `20261205100000_paralegal_actions_v1.sql` | `mio_paralegal_actions` (action history) + RLS | — |
| 2 | `20261205110000_court_records_v1.sql` | court portal registry / retrievals / parties | — |
| 3 | `20261205120000_court_monitoring_v1.sql` | `mio_court_monitoring` | — |
| 4 | `20261205130000_paralegal_authz_v1.sql` | `is_firm_staff()` + staff RLS hardening | 1, 2, 3 |
| 5 | `20261205140000_court_documents_v1.sql` | `mio_court_documents` | — |
| 6 | `20261219000000_paralegal_assignments_billing_v1.sql` | `mio_paralegal_assignments`, `mio_paralegal_assignment_items`, `mio_paralegal_billing_activities` + RLS | 4 (`is_firm_staff()`) |
| 7 | `20261219010000_paralegal_followup_billing_v1.sql` | `awaiting`, `follow_up_date`, `next_action` on assignments; `suggestion_basis` on billing | 6 |
| — | `consolidated_paralegal_court.sql` / `verify_paralegal_court_rls.sql` | consolidated reference + RLS verification | 1–5 |

**Key dependency:** migrations 6 and 7 reference `public.is_firm_staff()`, which is
created in migration 4 (`20261205130000_paralegal_authz_v1.sql`). Applying 6/7 before
4 fails with `function public.is_firm_staff() does not exist`.

## Environment variables

| Variable | Required | Notes |
|----------|----------|-------|
| `SUPABASE_URL` / `VITE_SUPABASE_URL` | Production | Auth + billing + work tracking |
| `SUPABASE_SERVICE_ROLE_KEY` | Production | Server-side writes (assignments, billing, reviews, court records). **Not set in Preview** — preview falls back to in-memory synthetic stores |
| `SUPABASE_ANON_KEY` / `VITE_SUPABASE_ANON_KEY` | All | User-auth RLS reads |
| `AI_GATEWAY_API_KEY` | Preview | AI Gateway auth (falls back to `VERCEL_OIDC_TOKEN`) |
| `AI_ZERO_DATA_RETENTION` | Preview | Enforces zero-retention provider allowlist (`anthropic`) |
| `PARALEGAL_DATA_MODE` | Preview | `synthetic` (default) or `live` |
| `SANDBOX_ENABLED` / `SANDBOX_BUDGET_MS` / `SANDBOX_SNAPSHOT_ID` | Preview | Computer Use sandbox |
| `PARALEGAL_MODEL` | Optional | Overrides `anthropic/claude-sonnet-5.5` |

## Isolated testing branch

Run all Paralegal verification against a **dedicated Supabase branch** (not
production). Do **not** use `SUPABASE_SERVICE_ROLE_KEY` from production in the
preview. For a fresh branch:

1. Apply migrations 1–7 in the order above.
2. Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and a branch-local
   `SUPABASE_SERVICE_ROLE_KEY` to the branch project.
3. Run `node --test tests/paralegal*.test.mjs tests/court*.test.mjs tests/work-tracker.test.mjs tests/computer-use.test.mjs tests/credential-store.test.mjs tests/filing-storage.test.mjs tests/sandbox-driver.test.mjs`.

## Safeguards (do not bypass)

- **Billing**: AI execution time is tracked separately from suggested billable time;
  nothing auto-posts to `mio_billing_entries` until a staff user approves a proposed
  activity. Posting is idempotent (`paralegal:<activityId>` upsert).
- **Email**: all outgoing email requires an explicit review approval before send.
- **Confidentiality**: `is_firm_staff()` gates RLS reads; server routes use
  `requireParalegalUser` (firm-domain email check).
