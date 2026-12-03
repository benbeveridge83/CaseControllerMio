# Email reader and mailbox-scoped Read actions — December 3, 2026

- Opened messages use a larger reader with sender/recipient details, Central time, a source-mailbox label, and rendered HTML in a script-free, network-restricted iframe. Plain text remains plain text.
- Every row and reader has Move to Read and Time. Row selection supports a bulk move with counts per mailbox; selection is deduplicated by mailbox plus message ID. Successful copies leave all views; failed copies remain selected with an actionable error. Read destinations are resolved independently in each source mailbox. Existing top-level Read takes precedence; one unambiguous nested Read is also supported. No folders are created.
- Graph reads and moves explicitly address `/users/{mailbox}`. This fixes a prior `/me` fallback that could label the signed-in user's messages as Service or Office when the same identity authorized those connections.
- Moving requires Mail.ReadWrite / Mail.ReadWrite.Shared. Existing read-only connections have a visible reconnect action. No mail is sent by this change.
- Time opens the existing billing form, with the matched matter, 0.1 hours, and “Respond to matter email.” Ambiguous/unmatched messages require a matter choice; the normal billing form remains editable and Save is explicit.
- By Matter has a sticky client-and-matter index; anchors scroll without changing Mio's route. Mailbox filtering separates Ben, Service, Office, and Billing.
- Suggested for Read uses conservative, explained suggestions for promotional mail, acknowledgments, or fully resolved messages. Apparent deadlines/action requests are excluded. Nothing moves automatically.

Validation: 23 focused tests cover source-specific folder routing, pagination, ambiguous/missing folders, unsafe pagination rejection, HTML isolation, billing defaults, client/matter navigation, and partial multi-mailbox moves. Production build passes. Live mailbox mutations require the user's reauthorization when an existing token is read-only; no real messages were moved during development.
