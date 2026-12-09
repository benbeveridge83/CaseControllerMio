# Email routing, source columns, bulk replies and Read destinations — December 9, 2026

## Findings
Read-only inspection confirmed open Sallah, Wedge and Shelita Sam matters, alongside closed Wedge matters and Ben/Law Firm test records. The old matcher indexed all matter contacts, including the firm's own recipient addresses, and did not inspect subject/body identifiers. That caused broad, repeated assignments to Ben/test matters. Service's move errors came from multiple nested folders named Read.

## Changes
- Restrict matching, sender tabs, filters and time-matter selection to open matters with active clients. Exclude firm/test client records and the firm's own email addresses as case evidence. A Finalized–Need Order phase does not close an explicitly open case.
- Rank subject/body cause numbers, full client names, surnames/spelling variants, linked client/party/counsel emails, and opposing-counsel names. Strong cause-number evidence takes precedence. Ambiguous shared counsel/surnames remain unassigned. Display client/matter/cause on matched rows. Unmatched Firm business and Personal buckets are clearly non-matter groups.
- Lists retrieve message body text for matching (up to 20,000 characters per message), while the reader and draft generator retrieve full bodies on demand. The API sends source folder names, and rows show separate Account and Folder columns.
- Bulk Draft replies to selected generates one suggested reply per unique source email, using full retrieved messages. Drafts appear under Email drafted, are editable in the reader, and persist in this browser per Mio user. Nothing is sent; draft errors are reported individually. No Outlook-provider draft is created by this feature.
- If several Read folders exist in a mailbox, return their full paths to an explicit chooser. Save the selected destination per user/mailbox in this browser and validate it in that source mailbox before every move. No folders are created or renamed. Successful moves leave the list; failures remain selected for manual retry.

## Validation
40 focused tests pass: actual subject examples (Sallah/Sala, Wedge/Wei, Shelita/Shalita Sam, 1430-42-F), body/counsel matching, cause precedence, closed/test exclusion, ambiguous matches, Account/Folder display, source-specific Read selection and retry, bulk draft generation, editable draft display, existing folder browsing and suggestion behavior. Production build passes. No live messages were moved or sent during development; the user's client/matter records were not modified.
