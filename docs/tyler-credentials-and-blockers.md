# Tyler e-filing: credentials you need to provide, and how to enter them securely

This is the precise list of inputs required to unblock each stage. Secrets are
never stored in source, git, browser, or chat. Enter them in the process
environment only, for a single run or as Vercel server-side environment
variables.

## Stage — immediate test (authenticate + read payment accounts)

Already in place: Stage endpoints, the `CaseControllerMio.pfx` signing
certificate, and the Stage user email `ben@beveridgelawfirm.com`.

You must provide (once, at the prompt):

| Item | Where it goes | How to enter |
|---|---|---|
| **Stage account password** | process env `TYLER_STAGE_USER_PASSWORD` | PowerShell `Read-Host -AsSecureString` (below) |
| Signing certificate PEM | `TYLER_STAGE_CERT_PEM` | export from `CaseControllerMio.pfx` |
| Signing private key PEM | `TYLER_STAGE_KEY_PEM` | export from `CaseControllerMio.pfx` |

Runbook (see also `docs/tyler-stage-authentication.md`):

```powershell
# 1. Export the PFX to PEM (cert + key) into the session only.
$pfx = '<path-to>\CaseControllerMio.pfx'
$cert = Get-PfxCertificate -FilePath $pfx
$certPem = "-----BEGIN CERTIFICATE-----`n" + ([Convert]::ToBase64String($cert.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Cert), 'InsertLineBreaks')) + "`n-----END CERTIFICATE-----"
$env:TYLER_STAGE_CERT_PEM = $certPem
# (Private key export: use openssl pkcs12 -in CaseControllerMio.pfx -nocerts -nodes -out key.pem)

$env:TYLER_STAGE_USER_EMAIL = 'ben@beveridgelawfirm.com'
$env:TYLER_STAGE_USER_PASSWORD = (Read-Host 'Stage password' -AsSecureString | ConvertFrom-SecureString -AsPlainText)

node scripts/tyler-stage-payment-accounts.mjs
```

This retrieves `GetPaymentAccountList` + `GetPaymentAccountTypeList` and prints a
**redacted** result (no password hash, no account tokens, card numbers reduced to
last-4). Report the redacted JSON back here to confirm the account + `PaymentID`.

## Production — read-only retrieval (`service@beveridgelawfirm.com`)

Already in place: read-only clients (`lib/efiling/tylerDataRetrieval.js`,
`tylerFirmServiceClient.js`), the operator script
(`scripts/tyler-readonly-probe.mjs`), and verified production endpoints.

Blocked on Tyler authorization (do **not** assume Stage acceptance carries over):

| Item | Owner | Status |
|---|---|---|
| Production signing certificate (or confirm the existing one works for prod) | Tyler | **needed** |
| Production Sending MDE location ID | Tyler/Kathy | **needed** |
| Production TOGA client key (separate from Stage) | Tyler | **needed** |
| EFSP registration / API authorization confirmation | Tyler | **needed** |
| Production account password (`service@beveridgelawfirm.com`) | You | **needed** (enter at prompt, never stored) |

Once the Tyler items are confirmed, run (see `docs/tyler-production-readonly.md`):

```powershell
$env:TYLER_ENVIRONMENT='production'
$env:TYLER_SIGNING_CERT_PEM='-----BEGIN CERTIFICATE-----...'
$env:TYLER_SIGNING_KEY_PEM='-----BEGIN PRIVATE KEY-----...'
$env:TYLER_USER_EMAIL='service@beveridgelawfirm.com'
$env:TYLER_USER_PASSWORD=(Read-Host 'Production password' -AsSecureString | ConvertFrom-SecureString -AsPlainText)
$env:TYLER_SENDING_MDE_LOCATION_ID='<from Tyler>'
$env:TYLER_FILING_LIMIT='3'
node scripts/tyler-readonly-probe.mjs
```

## Server-side (Vercel) credentials for the dashboard

When the read-only data layer is wired to the dashboard, the server needs the
signing cert/key as Vercel environment variables (never in the browser bundle):

- `TYLER_EFM_SIGNING_CERT`, `TYLER_EFM_SIGNING_PRIVATE_KEY` (PEM)
- `TYLER_EFM_ENVIRONMENT` (`stage` | `production`)
- `TYLER_EFM_SENDING_MDE_LOCATION_ID`
- The firm account email is not a secret; the password is entered interactively
  only during the operator run and is never a Vercel variable.

## What remains disabled

Filing submission, e-service, payment authorization, and any production filing
remain disabled. The new read-only pieces (`lib/efiling/tylerFilingHistory.js`,
`mioEfilingHistoryDashboard`, the import cache migration) perform no submission
and no charge.
