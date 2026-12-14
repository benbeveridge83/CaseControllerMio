# Tyler EFM historical-data + service-contact APIs (Case Controller Mio)

Verified 2026-12-11 against the live `texas-stage.tylertech.cloud` WSDLs and the
EFM v2026.2.2 sample messages. Two account types exist and must not be conflated:

- **Production filing account** `service@beveridgelawfirm.com` — holds the existing
  filing history, service contacts, payment accounts, and receipts. Data lives in
  **Production** (`efiletx.tylertech.cloud`).
- **Stage reviewer account** `ben@beveridgelawfirm.com` — Stage-only, for testing.

## Account compatibility

The EFM keys filings, service contacts, and payment accounts to the **firm** and the
**authenticated account**, not to the EFSP software. `AuthenticateUser` (email +
password) establishes a firm-scoped session, and the firm-scoped APIs return that
firm's data regardless of which EFSP originally submitted a filing. Mio can
therefore act as a separate EFSP while authenticating as `service@beveridgelawfirm.com`
and see the same firm history (each `MatchingFiling` even reports its originating
`SendingMDELocationID`/`FilingProvider`, so Mio can tell eFileTexas filings from its own).

**Requires testing:** confirming the production `GetFilingList` actually returns
filings submitted by the prior EFSP, and that no EFSP-scoping hides them.

## Capability → API map

| Capability | API operation (service) | Auth | Cross-EFSP |
|---|---|---|---|
| Filing history / prior envelopes | `FilingReviewMDE.GetFilingList` (query by case ID/number, date range, envelope, status, submitter) | firm user (`UserNameHeader`) | ✅ returns the firm's filings; **needs testing** |
| Filing status/dates/descriptions/envelope | `FilingReviewMDE.GetFilingStatus` (filing ID → status, fees, doc URLs) + `TylerFilingReviewMDE.GetEnvelopeFilingStatus` | firm user | ✅ (same) |
| Case service contacts (attorney e-service) | `CourtRecordMDE.GetServiceInformation` (case tracking ID → recipients) + `TylerCourtRecordMDE.GetServiceInformationHistory` | firm user + case access | ✅ (case-keyed) |
| Firm service contacts | `EFMFirmService.GetServiceContactList` / `GetServiceContact` / `GetPublicList` | firm user | ✅ (firm-keyed) |
| Filing fees / payment accounts | `FilingReviewMDE.GetFilingStatus` (fees assessed) + `GetFeesCalculation` (quote) + `EFMFirmService.GetPaymentAccountList` | firm user | ✅ fees; **transactions: no dedicated API** |
| File-stamped documents | `FilingReviewMDE.GetFilingStatus`/details (URLs to original + stamped) + `CourtRecordMDE.GetDocument` | firm user | ✅ (same) |
| Payment transactions / receipts | **No list/receipt API found** — only per-filing fees + account tokens | — | **needs Tyler clarification** |

## Status of each capability

| Capability | Confirmed in WSDL | Needs live test | Needs Tyler clarification |
|---|---|---|---|
| Filing history (GetFilingList) | ✅ (sample + WSDL) | ✅ (cross-EFSP visibility) | — |
| Filing status/dates (GetFilingStatus) | ✅ | ✅ | — |
| Case service contacts (GetServiceInformation) | ✅ | ✅ | — |
| Firm service contacts (GetServiceContactList) | ✅ | ✅ | — |
| Filing fees (per filing) | ✅ | ✅ | — |
| Stamped documents | ✅ (URLs in GetFilingStatus) | ✅ | — |
| Payment transactions/receipts list | ❌ | — | ✅ ask Tyler |
| Historical import (cross-EFSP) | ⚠ (firm-keyed, sample) | ✅ | ✅ confirm no EFSP-scoping |

## Historical import

`GetFilingList` + `GetFilingStatus` + `GetServiceInformation` are the read-only import
path. If Tyler scopes results to the submitting EFSP (not expected), then no cross-EFSP
access exists and we must ask Tyler for an authorized export/migration. **No portal
scraping; no bypassing access controls.**
