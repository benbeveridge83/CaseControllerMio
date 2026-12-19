# Paralegal — Testing Branch Installation & Verification

Target: `paralegal-testing` (project ref **`gcsqcaxmcayhbtacdnmz`**).
This branch is EMPTY (zero tables). This document is the complete, ordered,
schema-only installation that reproduces the Paralegal database surface for
synthetic testing — it does **not** copy production records, credentials, email
contents, or confidential documents.

## Why a manual schema is required

- The repo's `supabase/migrations/` folder contains the **Paralegal migrations**
  but **not** the foundational tables (`matters`, `clients`, `calendar_events`,
  `mio_billing_entries`, `mio_billing_rates`) — those live only in production and
  were never captured in the repo.
- `supabase/testing/00_foundational_schema.sql` reconstructs a **minimal,
  synthetic-safe** version of those tables from the application's access patterns.

## Dependencies / order

1. `00_foundational_schema.sql` — `matters`, `clients`, `calendar_events`,
   `mio_billing_entries`, `mio_billing_rates` + `pgcrypto` + grants/RLS.
2. The seven Paralegal migrations, in **timestamp order**:
   1. `20261205100000_paralegal_actions_v1.sql`
   2. `20261205110000_court_records_v1.sql`
   3. `20261205120000_court_monitoring_v1.sql`
   4. `20261205130000_paralegal_authz_v1.sql`  ← creates `is_firm_staff()`
   5. `20261205140000_court_documents_v1.sql`
   6. `20261219000000_paralegal_assignments_billing_v1.sql`
   7. `20261219010000_paralegal_followup_billing_v1.sql`
   - **6 and 7 depend on `is_firm_staff()` from 4** — applying them before 4 fails.
3. `02_synthetic_fixtures.sql` — synthetic clients/matters/calendar/billing/assignments.

## Interactive authentication (required once)

The Supabase CLI needs an access token scoped to the testing project. Run:

```bash
npx supabase login
```

A browser opens; log in as the account that owns `gcsqcaxmcayhbtacdnmz` and paste
the token back into the terminal. Verify with:

```bash
npx supabase projects list
```

## Installation (Supabase CLI)

```bash
cd <repo-root>

# 1. Link to the testing project (NOT production).
npx supabase link --project-ref gcsqcaxmcayhbtacdnmz

# 2. Apply the foundational schema via psql against the branch connection string.
#    Get the connection string from the dashboard: Project Settings → Database.
#    (Use the pooler or direct connection; the migrations need the postgres role.)
psql "$TESTING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/testing/00_foundational_schema.sql

# 3. Apply the seven Paralegal migrations in order.
for f in \
  20261205100000_paralegal_actions_v1.sql \
  20261205110000_court_records_v1.sql \
  20261205120000_court_monitoring_v1.sql \
  20261205130000_paralegal_authz_v1.sql \
  20261205140000_court_documents_v1.sql \
  20261219000000_paralegal_assignments_billing_v1.sql \
  20261219010000_paralegal_followup_billing_v1.sql; do
  psql "$TESTING_DATABASE_URL" -v ON_ERROR_STOP=1 -f "supabase/migrations/$f"
done

# 4. Create a synthetic staff user in auth.users (via Auth admin API or a
#    service-role INSERT), then apply fixtures (they reference that user's UUID).
#    Edit 02_synthetic_fixtures.sql to match the staff UUID you created.
psql "$TESTING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/testing/02_synthetic_fixtures.sql
```

## Verification

```bash
# Every query must return ZERO rows (zero rows = all checks pass).
psql "$TESTING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/verify_paralegal_assignments_billing.sql

# Quick table/RLS sanity check.
psql "$TESTING_DATABASE_URL" -c "select tablename, rowsecurity from pg_tables where schemaname='public' and tablename like 'mio_paralegal_%' order by tablename;"
```

## Safeguards

- Never run these commands against a `SUPABASE_URL` that is the production project.
- The fixtures use a fixed synthetic staff UUID `00000000-0000-0000-0000-000000000001`
  and clearly-synthetic names; no production data is present.
