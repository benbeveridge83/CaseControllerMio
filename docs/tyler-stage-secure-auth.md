# Tyler Stage — secure connection process + certificate security assessment

## Certificate assessment (corrected 2026-12-14)

The signing certificate `CaseControllerMio.pfx` was inspected directly:

| Property | Finding |
|---|---|
| **Issuer** | `CN=Tyler Technologies Odyssey File & Serve EFM Root CA, O=Tyler Technologies, E=odyssey@tylertech.com` — a **Tyler-issued** certificate, **not** self-signed |
| **Validity** | Not-after 2036-10-31 (valid) |
| **Private-key protection** | The `.pfx` imports with an **empty password** — the private key is **unprotected** |

**Correction:** an earlier draft incorrectly described this certificate as
self-signed. It is issued by Tyler's Odyssey File & Serve EFM Root CA. Tyler
already accepted it against the live Stage `CodeService` (HTTP 200), so a
Tyler-issued/registered X.509 certificate is what Tyler requires — and the
existing certificate satisfies that.

**The only issue is key protection**, not certificate validity or issuer. The
empty-password PFX means anyone who obtains the file can extract and use the
private key. Rotate it for that reason — and only that reason.

**Determination:** Tyler requires a Tyler-issued (or Tyler-registered) X.509
certificate. The existing certificate qualifies; a replacement is needed solely
to eliminate the unprotected-key risk. (See `docs/tyler-certificate-rotation-request.md`
for the TCP request text.)

## Secure connection process (built)

The signing certificate + private key are held **server-side only** (Vercel
environment variables). They never appear in the client bundle, the database,
source control, or logs. The Stage password is entered per-session and never
persisted or logged.

- **`api/tyler-stage-auth.js`** — Vercel serverless route (administrator-only).
- **`lib/efiling/tylerStageAuthHandler.js`** — verifies the caller's Mio session
  server-side, requires an **explicit administrator allowlist**
  (`TYLER_STAGE_ADMIN_EMAILS`), rejects a disallowed Origin, rate-limits per user,
  accepts the Stage password in the POST body, runs `AuthenticateUser` +
  `GetPaymentAccountList` + `GetPaymentAccountTypeList`, and returns only
  **redacted** results (no password, no PasswordHash, no account tokens, no full
  card numbers).
- **`scripts/tyler-export-stage-cert.mjs`** — one-time bootstrap that exports the
  `.pfx` to PEM and writes them to a **gitignored** `.env.local` (prints only the
  fingerprint, never the key).

## Environment variables (server-side / Vercel secrets)

```
TYLER_EFM_STAGE_SIGNING_CERT        # PEM (server only)
TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY # PEM (server only)
TYLER_EFM_STAGE_USER_EMAIL          # ben@beveridgelawfirm.com
TYLER_STAGE_ADMIN_EMAILS            # comma-separated administrator allowlist (exact)
TYLER_STAGE_ADMIN_ORIGINS           # optional Origin allowlist (CSRF defense-in-depth)
```

## Remaining steps (personal)

1. **Cert decision:** request a replacement with a strong password (to eliminate
   the unprotected-key risk), or explicitly authorize use of the existing key for
   Stage-only testing.
2. **Publish secrets:** run `vercel login`, then `vercel env add` for the
   variables above (paste the PEM values — never into chat).
3. **Run the test:** enter your Stage password in the admin form (administrator
   only) → `AuthenticateUser` + payment-account list execute server-side, and the
   redacted result is shown.

Filing submission, e-service, and payment authorization remain disabled.

