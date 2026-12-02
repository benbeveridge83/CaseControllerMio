# Tyler ECF5 E-Filing — Authoritative Field Inventory

Source of truth: Tyler EFM Documentation v2026.2.2 (ECF5), 9 July 2026 — reviewed
from `FilingAssemblyMDE.wsdl`, `reviewfilingcallback.xsd`, the subsequent-civil
`FilingMessage`/`PaymentMessage` samples, and the `NotifyFilingReviewComplete`
callback contract. This supersedes `docs/efiling-tyler-mapping.md`.

## How to read this inventory

- **Tyler identifier** — the real ECF5 field/identifier name. Never guess these
  from names, emails, or cause numbers.
- **Profile** — whether the value can be saved in a Matter E-Filing Profile
  (firm default + matter override) and reused verbatim on later filings.
- **Fresh lookup / confirm** — whether the value must be re-validated at filing
  time (it changes or is filing-specific), and when.

| # | Parameter | Tyler identifier | Profile (save/reuse) | Court-specific | Fresh lookup or confirm |
|---|-----------|------------------|----------------------|----------------|-------------------------|
| 1 | Court location | `CourtLocationID` (court/location code) | ✅ Save per matter | ✅ Yes | Re-validate if a filing targets a different court |
| 2 | Tyler case identifier | `CaseTrackingID` | ✅ Save per matter | ✅ Yes | Re-validate on first use in Tyler; confirm the case still matches |
| 3 | Cause number | `CaseNumberText` (display) | ✅ Save per matter | ✅ Yes | Confirm if the case number changes (e.g., refiled case) |
| 4 | Case category code | `CaseCategoryCode` (NIEM) | ✅ Save per matter | ✅ Yes | Confirm for initial filings |
| 5 | Case type code | `CaseTypeCode` (NIEM) | ✅ Save per matter | ✅ Yes | Confirm for initial filings |
| 6 | Filing party | `FilingPartyParticipantID` (Tyler participant) | ✅ Save per matter | ❌ No | Re-validate if party representation changes |
| 7 | Filing attorney | `FilingAttorneyParticipantID` + bar number | ✅ Save (firm default, matter override) | ❌ No | Confirm the attorney is still active/authorized |
| 8 | Filing mode | `FilingAction` = EFile / Serve / EFileAndServe | ✅ Save per matter | ❌ No | Filing-specific: confirm per document when needed |
| 9 | Filing code | `FilingCodeID` | ✅ Save mapping rule (classification → code) | ✅ Yes | ✅ Re-validate code availability per court/case type each filing |
| 10 | Service recipients | `ServiceContactID` (+ `ServiceTypeCode`, represented party ref) | ✅ Save list per matter | ❌ No | ✅ Re-validate each filing: contacts change; never guess from email |
| 11 | Payment account | Tyler `PaymentID` (TOGA) | ✅ Save per matter | ❌ No | ✅ Confirm account ownership/active before debit |
| 12 | Fee quote | fee amount + `quoteId` | ❌ Never save (ephemeral) | ✅ Yes | ✅ Fresh quote required every filing; verify against authorized ceiling |
| 13 | Lead document | PDF bytes + SHA-256 + page/byte count + `DocumentTypeCode`/`FilingComponentCode` | ❌ Never save | ❌ No | ✅ Selected per filing; digest verified server-side |
| 14 | Attachments | same as lead, with parent reference | ❌ Never save | ❌ No | ✅ Selected per filing |
| 15 | Document security | public / sensitive / confidential flag | ✅ Save as default | ❌ No | Confirm per document (sealed/confidential is filing-specific) |
| 16 | Message ID | generated `MessageID` | ❌ Never save | ❌ No | ✅ Generated per submission (idempotency) |
| 17 | Envelope / filing ID | returned `EnvelopeID` / `FilingID` | ❌ Never save (response) | ❌ No | ✅ Returned by Tyler; recorded durably, never reused |
| 18 | Sending MDE location | `SendingMDELocationID` (EFSP) | ✅ Save (firm-level) | ❌ No | Confirm EFSP config |

## What can be saved vs. what must be looked up

**Save in the Matter E-Filing Profile (reuse every filing):**
court location, Tyler case identifier, cause number, case category/type, filing
party, filing attorney, filing mode, payment account, document security default,
service-recipient list, and the filing-code mapping rules.

**Always look up / confirm fresh at filing time:**
- **Filing-code availability** — a code valid for one court/case type may be
  unavailable for another; re-validate against the court's current code list.
- **Service contacts** — real Tyler `ServiceContactID`s must be re-resolved from
  the current case's service list; saved recipients are a convenience cache, not
  an authority.
- **Fee quote** — fees change and depend on filing code + service selection;
  obtain a fresh `quoteId` and check it against the authorized maximum.

## Notes / gaps to resolve in Tyler Stage

- The current sample `NotifyFilingReviewComplete` message does **not** expose a
  definitive accepted/rejected code; the status resolver remains `unknown` until
  a real Stage message is observed.
- `FilingStatusAugmentation` / `ReviewCommentsText` are parsed but not yet mapped
  to a binary decision.
- TOGA payment-account lookup and fee quotation are documented but not yet wired;
  confirm the exact `PaymentMeans`/TOGA request in Stage.
