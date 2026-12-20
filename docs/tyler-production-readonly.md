# Tyler production read-only retrieval (Case Controller Mio)

Goal: read the firm's existing e-filing history and service contacts from the
Tyler Texas **production** EFM, without ever submitting a filing, initiating a
payment, or enabling e-service. Production account: `service@beveridgelawfirm.com`.

## Verified production endpoints (HTTP 200, no credentials needed for the check)

| Purpose | Production endpoint |
|---|---|
| Authenticate a firm user | `https://texas.tylertech.cloud/EFM/EFMUserService.svc` |
| Payment accounts / service contacts | `https://texas.tylertech.cloud/EFM/EFMFirmService.svc` |
| Filing history + filing status | `https://texas.tylertech.cloud/efm/v5/FilingReviewService.svc` |
| Case service recipients | `https://texas.tylertech.cloud/efm/v5/CourtRecordService.svc` |

Stage equivalents use `texas-stage.tylertech.cloud` with the same paths.
Tyler's own EFM v2026 sample `app.config` also references the historical Texas
host `certify.texfile.com/EFM/EFMUserService.svc`; `texas.tylertech.cloud` is the
host that answers today (confirmed live), so it is used as the default.

The production `EFMFirmService.svc?wsdl` advertises the same binding as Stage:
**Basic256 + OptimizedMimeSerialization (MTOM) + X.509 endorsing token +
UserNameHeader**. The WCF transport (`tylerStageTransport.postWcfSoap`) is
environment-agnostic, so the same code path serves both.

## What is required before live production calls (do not assume Stage acceptance)

1. **A production signing certificate.** Stage acceptance of the `CaseControllerMio.pfx`
   certificate proves only Stage. Production is a separate environment and Tyler may
   require a production-issued (or production-registered) X.509 signing certificate.
   Confirm with Tyler whether the existing certificate is valid for production or a
   separate production certificate request (TCP ticket) is required.
2. **EFSP registration / API authorization.** A firm's own production login is not,
   by itself, proof that Tyler has authorized Mio as an EFSP for production. Confirm
   that Mio's EFSP registration and the production TOGA client key (separate from the
   Stage TOGA key) are in place before calling the production MDE services.
3. **Sending MDE location ID.** Every ECF5 request carries `ecf:SendingMDELocationID`.
   This is the EFSP's MDE identifier and must be the production value issued by Tyler
   (still outstanding from Tyler/Kathy).
4. **Inbound signing certificate.** Only needed for callback/response signature
   verification; not needed for these read-only request calls (TLS protects the
   response).

## Credential handling (operator side)

- The production password is never stored in source, git, browser, or chat.
- Enter it in the session only, e.g. `Read-Host -AsSecureString`, then export the
  PEM cert/key + password into the process environment for the single run.
- The operator script never prints the password, the `PasswordHash`, or account
  tokens; card numbers are reduced to last-4 and filing output is summarized.

## Runbook

```powershell
$env:TYLER_ENVIRONMENT='production'
$env:TYLER_SIGNING_CERT_PEM='-----BEGIN CERTIFICATE-----...'
$env:TYLER_SIGNING_KEY_PEM='-----BEGIN PRIVATE KEY-----...'
$env:TYLER_USER_EMAIL='service@beveridgelawfirm.com'
$env:TYLER_USER_PASSWORD=(Read-Host 'Production password' -AsSecureString | ConvertFrom-SecureString -AsPlainText)
$env:TYLER_SENDING_MDE_LOCATION_ID='<from Tyler>'
$env:TYLER_FILING_LIMIT='3'          # start with a small sample
node scripts/tyler-readonly-probe.mjs
```

The script runs, in order: `AuthenticateUser` → `GetPaymentAccountList` +
`GetPaymentAccountTypeList` + `GetServiceContactList` → `GetFilingList` →
(per filing, capped) `GetFilingStatus` + `GetServiceInformation`. Output is a
redacted JSON summary. Start with a limited `GetFilingList` (a date range or a
known case number) rather than an unbounded list.

## Verification checklist before trusting the output

- [ ] Confirm returned filings belong to Beveridge Law Firm (case numbers/parties
      match known matters), not another firm.
- [ ] Identify the originating EFSP per filing via `FilingProvider` /
      `SendingMDELocationID` (surfaced by `parseTylerFilingListResponse`).
- [ ] Distinguish **assessed** fees (`EnvelopeFee`/`FilingFee`, `ChargeIndicator`)
      from any **completed** charge (`Payment` block: `TransactionID`/`OrderID`).
      A filing-status fee is not proof of payment.
- [ ] Confirm `GetServiceInformation` returns case service recipients only for
      cases the firm is authorized to see.

## Safeguards

Filing submission, e-service, payment authorization, and any production-filing
capability remain disabled. The read-only clients in `lib/efiling/` submit no
envelope and call no payment/charge operation. Production retrieval uses strictly
read-only operations (`AuthenticateUser`, `GetFilingList`, `GetFilingStatus`,
`GetServiceInformation`, `GetServiceContactList`, `GetPaymentAccount*List`).

## Status

- Endpoints: **verified reachable** (production, HTTP 200).
- Live retrieval: **pending** the production password + production cert/EFSP
  authorization + Sending MDE location ID. No production call has been executed yet.
- Unit tests: all read-only parsers + clients are covered; the operator script is
  run manually.
