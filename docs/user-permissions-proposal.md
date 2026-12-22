# Current Mio Users & Proposed Permissions (for your approval)

## Current users (from `auth.users`, production)

| Email | User id | Proposed permission |
| --- | --- | --- |
| `ben@beveridgelawfirm.com` | `726c048e-cc35-4364-b17f-acaf64bcf293` | **Firm-wide** (`*`) — owner/administrator |
| `scott.wedge@ymail.com` | `cfc208fa-5590-4045-b6e7-198d2c65161f` | **Personal Injury only** (`personal_injury`) |

## ⚠️ Blocking issue: the colleague's email is not a firm domain

`scott.wedge@ymail.com` does not end in `@beveridgelawfirm.com`, so the existing
firm-staff gates — `requireParalegalUser` (API) and `is_firm_staff()` (RLS) —
would **deny him entirely**, regardless of any department grant.

To grant him Personal-Injury-only access you must first add him to an explicit
staff allowlist (not infer from email domain). Options:

1. **Recommended — configurable allowlist**: add a `MIO_STAFF_EMAILS` (or
   `MIO_DEPARTMENT_STAFF_EMAILS`) env var / a `mio_staff_allowlist` table, and
   update `requireParalegalUser` + `is_firm_staff()` to accept those addresses in
   addition to `@beveridgelawfirm.com`. Add `scott.wedge@ymail.com` there.
2. Give him a `@beveridgelawfirm.com` address (e.g. a licensed alias).

Once he passes the staff gate, grant `personal_injury` (NOT `'*'`) via the
explicit grant migration (`20261223030100_firm_wide_grants_explicit.sql`) or the
Connections → Recordings screen.

## Resulting access matrix (after the above fix)

| Surface | `ben@` (firm-wide) | `scott@` (PI-only) |
| --- | --- | --- |
| Personal Injury recordings/matters | ✅ | ✅ |
| Family Law recordings/matters | ✅ | ❌ |
| Firm-wide accounting / Clio / billing | ✅ | ❌ |
| Firm email / OneDrive | ✅ | ❌ |
| AI Paralegal (matter-scoped) | ✅ all | ✅ PI matters only |
| Grant/revoke department access | ✅ | ❌ |

## Approve / edit

Reply with the exact list of firm-wide vs department-restricted users (and their
emails) and I'll encode it into `20261223030100_firm_wide_grants_explicit.sql` and
the staff allowlist.
