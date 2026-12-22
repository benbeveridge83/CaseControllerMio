# Deny-by-Default Authorization — Migration Plan & Security Audit

## What changed

The authorization model is now **deny by default**. Access is granted explicitly
via `mio_department_memberships`:

| Grant | Meaning |
| --- | --- |
| `department = '*'` | Firm-wide (all departments + firm-wide accounting) |
| `department = 'personal_injury'` | Personal Injury only |
| `department = 'family_law'` | Family Law only |
| (no rows) | **DENIED** — nothing |

Firm-wide access is never inferred from the absence of memberships. It must be
explicitly granted by an authorized administrator (the `grant_membership` action /
Connections screen, which itself requires a `'*'` grant).

## Migration order (run in a Supabase SQL editor or `supabase db push`)

1. `20261222000000_recordings_v1.sql` — recordings tables (does not exist in prod yet).
2. `20261223000000_recordings_departments_v1.sql` — department columns, membership table, recordings RLS.
3. `20261223010000_recordings_department_matters_rls.sql` — `matters.department`, `matter_department()`, matters/accounting RLS.
4. `20261223020000_recordings_deny_default_authz.sql` — **deny-by-default**: redefines access functions, backfills `'*'`, and replaces production SELECT policies on matters/clients/billing.
5. `verify_department_rls.sql` then `verify_deny_default_rls.sql` — assertions.

## Preserving existing authorized staff access

Step 4 includes a backfill that grants `'*'` to every `@beveridgelawfirm.com`
user who has **no** membership rows yet:

```sql
insert into public.mio_department_memberships (user_id, department)
select u.id, '*'
from auth.users u
where lower(coalesce(u.email,'')) like '%@beveridgelawfirm.com'
  and not exists (select 1 from public.mio_department_memberships m where m.user_id = u.id)
on conflict (user_id, department) do nothing;
```

- Existing firm staff (no grants) → become **firm-wide** (`'*'`).
- The colleague already holding `personal_injury` → stays **PI-only**.

After migration, verify the grant list, then deliberately issue `personal_injury`
(not `'*'`) to the colleague. To later make someone firm-wide, grant `'*'`.

## Production security audit (found during this work — needs your attention)

These are **pre-existing** issues on `vnnkxqpyndidnjbrbywz` (production), surfaced
by the Supabase advisor and direct policy inspection:

1. **CRITICAL — 4 tables have RLS disabled** and are fully exposed to `anon`/`authenticated`:
   `public.organizations`, `public.positions`, `public.app_pages`,
   `public.position_permissions`. Anyone with the anon key can read/write every row.
   Recommended (do **not** auto-apply without deciding on policies):
   ```sql
   alter table public.organizations enable row level security;
   alter table public.positions enable row level security;
   alter table public.app_pages enable row level security;
   alter table public.position_permissions enable row level security;
   ```
   Then add explicit SELECT policies for firm staff.
2. **Matters/clients are currently readable by ANY authenticated user**
   (`Allow authenticated users to read matters/clients`). Step 4 replaces these
   with department-scoped policies.
3. **Billing tables** (`mio_billing_entries`, `mio_billing_rates`) are owner-scoped
   but not accounting-gated; Step 4 makes them firm-wide-only.

## Enforcing PI-only isolation across surfaces

The deny-by-default model is enforced at four layers:

- **Database (RLS)** — recordings + child tables, matters, clients, and accounting
  (firm-wide only). This is the backstop for every API.
- **API** — `api/recordings.js` uses `requireDepartment`/`requireFirmWide` and
  `filterByScope` on every recordings action; membership management is firm-wide-only.
- **Storage** — audio/transcripts served via authorized, short-lived URLs gated by
  the same department check.
- **AI search** — the Paralegal recordings tools filter by department scope and
  reject cross-department reads.

**Remaining gap to close before you consider the PI isolation complete:** the
broader Mio surfaces (matter dashboard direct reads, email, global search, and the
non-recordings Paralegal tools) rely on the **database RLS** for matters/clients/
accounting, but the server-side APIs for email/court/global-search still use the
service role and do not yet apply the department scope at the application layer.
RLS on `matters`/`clients`/`billing` (step 4) closes the data path for any
user-session (JWT) query, but service-role code paths that return matter data to
a restricted user must also add a `requireDepartment`/`requireFirmWide` gate. This
is the next hardening pass; it is flagged, not yet implemented.

## Verification (what was tested now)

- **JS**: `node --test tests/recordings-*.test.mjs tests/paralegal-agent.test.mjs` → 69 pass.
- **Build**: `vite build` succeeds.
- **Postgres logic**: the deny-by-default boolean + `matter_department` CASE
  expressions were evaluated against the live Postgres and produce the expected
  results (empty scope denied, PI-only sees PI but not Family Law, firm-wide sees all).
- **Post-migration**: run `verify_department_rls.sql` + `verify_deny_default_rls.sql`
  (simulated-role assertions) after applying the migrations in a staging environment.

## Do not

- Auto-apply the RLS-enablement for the 4 exposed tables without choosing policies.
- Issue `'*'` to the colleague.
- Deploy until the above gap (service-role API hardening) is closed and you approve.
