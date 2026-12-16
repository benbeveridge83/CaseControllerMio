# Tyler e-filing expense capture, reconciliation, and billing (plan)

## Filing identity

- **Production filing identity: `service@beveridgelawfirm.com`** — the firm's
  existing e-file/e-serve account. All production `AuthenticateUser` +
  firm-scoped reads use this account.
- **Stage testing identity: `ben@beveridgelawfirm.com`** — used only for the
  Stage payment-account test and certification runs.
- The Stage operator script / admin route currently use `ben@…`; production
  retrieval uses `service@…` (already wired in `scripts/tyler-readonly-probe.mjs`
  and `docs/tyler-production-readonly.md`).

## Existing account integration + cross-EFSP

Tyler's EFM keys filings, service contacts, and payment accounts to the **firm +
authenticated account**, not to the EFSP software. Authenticating as
`service@beveridgelawfirm.com` should therefore surface the firm's full history
regardless of which EFSP originally submitted each filing (each `MatchingFiling`
reports its originating `FilingProvider`/`SendingMDELocationID`). **This is
unconfirmed until a live production `GetFilingList` is run** — if Tyler scopes by
submitting EFSP, an authorized export/migration must be requested.

## What Tyler exposes via the API vs. requires an export

| Data | Source (API) | Notes |
|---|---|---|
| Filing history | `GetFilingList` | envelope + filing id, case, dates, status, EFSP |
| Assessed fees | `GetFilingStatus` (`EnvelopeFee`/`FilingFee`) | `ChargeIndicator` distinguishes assessed lines |
| Paid amount (per filing) | `GetFilingStatus` (`Payment` block) | `TransactionID`, `OrderID`, amount, card last-4 |
| File-stamped documents | `GetFilingStatus` (`BinaryURI`) | per-document download URL (receipt-equivalent) |
| Case service contacts | `GetServiceInformation` | case-keyed recipients |
| Firm service contacts | `GetServiceContactList` | firm-keyed e-service contacts |
| Payment accounts | `GetPaymentAccountList` / `GetPaymentAccountTypeList` | account metadata only |
| **Consolidated payment/receipt ledger** | **not exposed** | no `GetPaymentTransactionList` / receipt-list API — needs Tyler export or clarification |
| **Historical charges not tied to a filing** | **not exposed** | e.g., account top-ups, standalone convenience fees |

**Consequence:** per-filing paid amounts and receipt URLs are retrievable
read-only; a firm-wide charges ledger (all transactions) is **not** — that is the
gap to raise with Tyler for the full historical audit.

## Historical expense audit (once production read access is authorized)

1. `GetFilingList` (date-bounded) → filings.
2. Per filing: `GetFilingStatus` → status, assessed fees, `Payment` block
   (TransactionID/OrderID/amount), documents.
3. `GetServiceInformation` per case → service recipients.
4. Match filings to Mio matters by **normalized case number**
   (`matchFilingsToMatters`), never by party-name guess; ambiguous matches are
   flagged for manual resolution.
5. Cross-reference the paid amounts against:
   - `mio_billing_entries` (Mio expenses),
   - `mio_lawpay_ledger_entries` (LawPay transactions),
   - `mio_invoices` (billed amounts).
6. Emit a **review-only report** (no auto-invoicing): client, matter, filing date,
   description, envelope number, actual amount paid, receipt availability, and
   billed/unbilled/uncertain/duplicate flags. Assessed fees are shown separately
   from actually-paid amounts; never conflated.

## Automatic future expense billing (design — not enabled until certified)

When Mio submits an e-filing/e-service transaction:

1. Associate the transaction with the matter by **case number** (and envelope id).
2. On confirmed charge (callback/NFRC with `TransactionID`), create a
   **reimbursable client expense** in `mio_billing_entries`, subject to the matter's
   fee agreement and billing rules.
3. Attach the receipt (file-stamped `BinaryURI` download → stored receipt record)
   and retain the **envelope number** + **transaction identifier**.
4. **Idempotency:** dedupe on a stable key — `environment + envelope_id + filing_id
   + transaction_id` — so repeated Tyler status updates or an already-recorded
   expense never create a duplicate.
5. The expense appears in the matter's billing records and flows into the normal
   invoice workflow.

## Safeguards

- No filing submission, e-service, or payment authorization until Tyler Stage
  testing and production certification complete.
- Historical audit is read-only; nothing is auto-invoiced.
- Service contacts are populated from Tyler per case, but recipients require
  review before any submission.

## Remaining to resolve

1. Tyler: confirm cross-EFSP visibility of `service@…` history (or authorize an
   export/migration).
2. Tyler: confirm whether a consolidated payment/receipt ledger export exists.
3. Map Tyler `TransactionID`/`OrderID` to LawPay/Mio ledger records (after the
   first live retrieval produces real identifiers).
