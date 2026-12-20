# Paralegal — Consolidated Migration & Configuration Checklist

This documents every database migration and environment variable the Mio AI
Paralegal depends on, in dependency order, so a fresh or isolated branch can be
stood up deterministically.

## Migration order (apply top-to-bottom)

| # | Migration | Creates / Changes | Depends on |
|---|-----------|-------------------|------------|
| 1 | `20261101100000_microsoft_graph_foundation_v1.sql` | `mio_microsoft_tokens`, `mio_paralegal_reviews`, `mio_microsoft_sync_state` | — |
| 2 | `20261115000000_email_dashboard_v1.sql` | `mio_email_tokens`, `mio_email_folder_settings`, `mio_email_resolutions`, `mio_email_categorizations` | — |
| 3 | `20261205100000_paralegal_actions_v1.sql` | `mio_paralegal_actions` (action history) + RLS | — |
| 4 | `20261205110000_court_records_v1.sql` | court portal registry / retrievals / parties | — |
| 5 | `20261205120000_court_monitoring_v1.sql` | `mio_court_monitoring` | — |
| 6 | `20261205130000_paralegal_authz_v1.sql` | `is_firm_staff()` + staff RLS hardening | 3, 4, 5 |
| 7 | `20261205140000_court_documents_v1.sql` | `mio_court_documents` | — |
| 8 | `20261214163550_mio_texas_opinions.sql` | `mio_texas_opinions` + `mio_search_texas_opinions()` | — |
| 9 | `20261214182138_mio_firm_opinion_search.sql` | `mio_search_firm_texas_opinions()` (firm-gated) | 8 |
| 10 | `20261214194027_mio_research_history.sql` | `mio_research_history` + RLS | — |
| 11 | `20261219000000_paralegal_assignments_billing_v1.sql` | `mio_paralegal_assignments`, `mio_paralegal_assignment_items`, `mio_paralegal_billing_activities` + RLS | 6 (`is_firm_staff()`) |
| 12 | `20261219010000_paralegal_followup_billing_v1.sql` | `awaiting`, `follow_up_date`, `next_action` on assignments; `suggestion_basis` on billing | 11 |
| 13 | `20261220000000_paralegal_pilot_state_v1.sql` | `mio_paralegal_pilot_state` (DB-backed kill switch) | — |

**Key dependency:** migrations 11 and 12 reference `public.is_firm_staff()`, which is
created in migration 6 (`20261205130000_paralegal_authz_v1.sql`). Applying 11/12 before
6 fails with `function public.is_firm_staff() does not exist`.

**Idempotency note:** migrations 8, 9, and 10 (Texas Research) use bare
`create table` / `create function` / `create index` / `create policy` (no
`if not exists` / `or replace`). They apply cleanly through the Supabase
migration runner (each runs exactly once), but will **fail on manual re-apply**
if the objects already exist. All other Paralegal migrations are idempotent.

**External dependency (not a versioned migration):** billing posting writes to the
existing Mio table `mio_billing_entries`. That table is created outside the
`supabase/migrations/` set — either it already exists in production (weekly billing /
appointed billing) or it is created by the "Case Controller Mio relational tables
phase 2" SQL from the Mio settings downloader (`src/App.jsx` →
`downloadMioRelationalPhase2Sql`). Verify `public.mio_billing_entries` exists in
production before enabling posting, or approved billing entries will fail to post.

## Environment variables

| Variable | Required | Notes |
|----------|----------|-------|
| `SUPABASE_URL` / `VITE_SUPABASE_URL` | Production | Auth + billing + work tracking |
| `SUPABASE_SERVICE_ROLE_KEY` | Production | Server-side writes (assignments, billing, reviews, court records, kill-switch read). **Not set in Preview** — preview falls back to in-memory synthetic stores |
| `SUPABASE_ANON_KEY` / `VITE_SUPABASE_ANON_KEY` | All | User-auth RLS reads |
| `AI_GATEWAY_API_KEY` | Production | AI Gateway auth (gateway-only ZDR; no direct-provider fallback) |
| `AI_ZERO_DATA_RETENTION` | Production | Enforces zero-retention provider allowlist (`anthropic`) + gateway-only routing |
| `PARALEGAL_DATA_MODE` | Preview | `synthetic` (default) or `live` |
| `PARALEGAL_PRODUCTION_ENABLED` | Production | `"true"` enables the production pilot (kill switch) |
| `PARALEGAL_PILOT_ATTORNEYS` | Production | **Mandatory** comma-separated attorney allowlist (fails closed when empty) |
| `PARALEGAL_PRODUCTION_SUPABASE_URL` | Production | Exact production Supabase URL the pilot may run against (fails closed when empty) |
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
