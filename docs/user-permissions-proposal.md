# Current Mio Users & Proposed Permissions (for your approval)

## Current users (from `auth.users`, production)

| Email | User id | Proposed permission |
| --- | --- | --- |
| `ben@beveridgelawfirm.com` | `726c048e-cc35-4364-b17f-acaf64bcf293` | **Firm-wide** (`*`) — owner/administrator |
| `scott.wedge@ymail.com` | `cfc208fa-5590-4045-b6e7-198d2c65161f` | **DO NOT GRANT** (you will confirm the intended PI colleague separately) |

## ⚠️ Note on the colleague's email domain

Any department-restricted colleague whose email is **not** `@beveridgelawfirm.com`
(e.g. the `@ymail.com` address above) is denied entirely by the existing firm-staff
domain gate (`requireParalegalUser` / `is_firm_staff()`), regardless of grants. When
you confirm the intended PI colleague, you must also add them to an explicit staff
allowlist (`MIO_STAFF_EMAILS`) or give them a firm address.

## Resulting access matrix (after the confirmed colleague is granted)

| Surface | `ben@` (firm-wide) | confirmed PI colleague |
| --- | --- | --- |
| Personal Injury recordings/matters | ✅ | ✅ |
| Family Law recordings/matters | ✅ | ❌ |
| Firm-wide accounting / Clio / billing | ✅ | ❌ |
| Firm email / OneDrive | ✅ | ❌ |
| AI Paralegal (matter-scoped) | ✅ all | ✅ PI matters only |
| Grant/revoke department access | ✅ | ❌ |

## Approve / edit

Reply with the exact list of firm-wide vs department-restricted users (and their
emails), and I'll encode it into `20261223030100_firm_wide_grants_explicit.sql` and
the staff allowlist. Until then, **no one but `ben@beveridgelawfirm.com` is
firm-wide, and Scott Wedge is not granted access.**

