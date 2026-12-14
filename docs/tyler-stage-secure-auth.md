# Tyler Stage — secure connection process + certificate security assessment

## Certificate security assessment (findings, 2026-12-14)

The existing signing certificate `CaseControllerMio.pfx` was inspected:

| Finding | Detail | Risk |
|---|---|---|
| **Empty password** | The `.pfx` imports with a blank password | The private key is **unprotected** — anyone with the file can extract and use it |
| **Self-signed** | Subject/issuer `CN=https://case-controller-mio.vercel.app, O=Case Controller Mio` (not a Tyler-issued CA cert) | May not satisfy Tyler EFM's "Tyler-issued X.509" requirement for SOAP signing |

**Recommendation:** request a **Tyler-issued replacement with a strong PFX password** before production use (and ideally before Stage). The current key should be treated as potentially compromised. This aligns with the existing `docs/tyler-certificate-rotation-request.md` (TCP request) and `docs/tyler-stage-certificate-security.md`.

## Secure connection process (built)

The signing certificate + private key are held **server-side only** (Vercel environment
variables). They never appear in the client bundle, the database, source control, or
logs. The Stage password is entered per-session and never persisted.

- **`api/tyler-stage-auth.js`** — Vercel serverless route (administrator-only).
- **`lib/efiling/tylerStageAuthHandler.js`** — verifies the caller's Mio session
  server-side, refuses non-`@beveridgelawfirm.com` callers, accepts the Stage
  password in the POST body, runs `AuthenticateUser` + `GetPaymentAccountList` +
  `GetPaymentAccountTypeList`, and returns only **redacted** results (no password,
  no PasswordHash, no account tokens, no full card numbers).
- **`scripts/tyler-export-stage-cert.mjs`** — one-time bootstrap that exports the
  `.pfx` to PEM and writes them to a **gitignored** `.env.local` (prints only the
  fingerprint, never the key).

## Environment variables (server-side / Vercel secrets)

```
TYLER_EFM_STAGE_SIGNING_CERT        # PEM (server only)
TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY # PEM (server only)
TYLER_EFM_STAGE_USER_EMAIL          # ben@beveridgelawfirm.com
```

## Remaining steps (personal)

1. **Cert decision:** request a Tyler-issued replacement with a strong password
   (recommended), or explicitly authorize use of the existing unprotected key for
   Stage-only testing.
2. **Publish secrets:** run `vercel login`, then `vercel env add` for the three
   variables above (paste the PEM values — never into chat).
3. **Run the test:** enter your Stage password in the admin form (administrator
   only) → `AuthenticateUser` + payment-account list execute server-side, and the
   redacted result is shown.

Filing submission, e-service, and payment authorization remain disabled.
