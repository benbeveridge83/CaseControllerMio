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

## Installation (verified procedure — applied successfully 2026-12-19)

The testing branch `gcsqcaxmcayhbtacdnmz` is a branch of `CaseControllerMio` and was
created with a broken migration history (`MIGRATIONS_FAILED`). The repo's
`supabase/migrations/` folder is **incomplete** (it lacks the foundational tables),
so the clean approach is a **remote reset** with a minimal, self-contained migration
set. The following was executed successfully:

```bash
# 1. A clean, isolated project dir with ONLY the foundational + Paralegal migrations.
mkdir -p paralegal-testing-install/supabase/migrations
cp supabase/testing/00_foundational_schema.sql \
   paralegal-testing-install/supabase/migrations/20261204000000_testing_foundational_schema.sql
for f in \
  20261205100000_paralegal_actions_v1.sql \
  20261205110000_court_records_v1.sql \
  20261205120000_court_monitoring_v1.sql \
  20261205130000_paralegal_authz_v1.sql \
  20261205140000_court_documents_v1.sql \
  20261219000000_paralegal_assignments_billing_v1.sql \
  20261219010000_paralegal_followup_billing_v1.sql; do
  cp "supabase/migrations/$f" "paralegal-testing-install/supabase/migrations/$f"
done
printf 'project_id = "gcsqcaxmcayhbtacdnmz"\n' > paralegal-testing-install/supabase/config.toml

# 2. Link + reset (resets the broken branch and applies the clean migrations).
cd paralegal-testing-install
npx supabase link --project-ref gcsqcaxmcayhbtacdnmz
npx supabase db reset --remote=gcsqcaxmcayhbtacdnmz --no-seed --yes

# 3. Verify (all 8 migrations should show Local == Remote).
npx supabase migration list --remote=gcsqcaxmcayhbtacdnmz
```

## Synthetic staff login (interactive — requires the Auth dashboard/admin API)

The fixtures reference a fixed staff UUID. Create the matching staff account first:

1. Supabase dashboard → project `gcsqcaxmcayhbtacdnmz` → **Authentication → Users →
   Add user**, with an email ending in `@beveridgelawfirm.com` (required by
   `is_firm_staff()`), e.g. `paralegal.test@beveridgelawfirm.com`.
2. Copy the user's `id` (UUID) from the dashboard.
3. Edit `supabase/testing/02_synthetic_fixtures.sql` and replace
   `00000000-0000-0000-0000-000000000001` with that UUID.
4. Apply fixtures via the SQL editor (or `psql` with the branch connection string).

### Staff password rotation (fresh rotation generated, pending apply)

The synthetic staff password is **not committed** anywhere. `03_staff_and_fixtures.sql`
sets a non-login placeholder, and the real password is rotated out-of-band:

- A fresh rotation is generated locally in `paralegal-testing-install/` (gitignored,
  never committed):
  - `paralegal-testing-install/TESTING_PASSWORD.txt` — the new plaintext password.
  - `paralegal-testing-install/supabase/migrations/20261221000000_rotate_staff_password.sql`
    — a single `UPDATE auth.users SET encrypted_password = extensions.crypt(…, extensions.gen_salt('bf', 10))`
    for `paralegal.test@beveridgelawfirm.com`.
- **To apply:** `cd paralegal-testing-install && npx supabase db push --remote=gcsqcaxmcayhbtacdnmz`
  (or Authentication → Users → Reset password in the dashboard).
- **To verify:** sign in to the Preview as `paralegal.test@beveridgelawfirm.com` using the
  password from `TESTING_PASSWORD.txt`, then hit `/api/paralegal/connection_test`.
- To rotate again: regenerate the password + migration (do not commit either file).

## Verification

```bash
# Every query must return ZERO rows (zero rows = all checks pass).
psql "$TESTING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/verify_paralegal_assignments_billing.sql
```

## Important migration note

`mio_paralegal_billing_activities.references` was renamed to **`refs`** because
`references` is a reserved keyword in PostgreSQL. The store maps `refs` (column) to
`references` (application field).

