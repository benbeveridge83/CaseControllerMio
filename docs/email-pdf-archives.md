# Matter email PDF archives

Use **Save PDF** on an email, **Save selected PDFs** for selected rows, and **Saved email PDFs** to search saved copies by client, matter, chain, participant or date. The confirmation screen requires an open matter and an existing OneDrive matter root. A verified E-file path can suggest its parent; ambiguous paths remain blank for explicit selection.

Files are stored under `Matter/Emails/Subject [thread key]/UTC timestamp - Subject - From surname - To surname - CC surname [snapshot key].pdf`. Participant summaries are bounded; full To/CC lists are in the PDF and searchable metadata. The timestamp belongs to the message, not the save attempt. Each new reply preserves its quoted history in a new snapshot. Same-message saves reuse the record across source mailbox copies and Graph message moves. Missing Internet Message-ID uses a mailbox-specific fallback.

PDFs preserve selectable message text and quoted history. Images and HTML styling are not preserved. Attachment names and sizes are listed; attachment contents are not embedded. Unsupported font glyphs are replaced with `?`.

OneDrive uses the existing Microsoft browser connection with Files.ReadWrite.All. It may ask the user to reconnect Microsoft. No new email OAuth scope or Vercel function is introduced. Missing matter roots are never created. Only the Emails and chain subfolders are created. Uploads request conflict=fail; existing PDFs are read and SHA-256 checked, never overwritten. Both PDF copies are downloaded and verified before completing the receipt. Concurrent saves use a database lease; interrupted attempts reuse the receipt and deterministic filename.

Mio PDF bytes use the private `mio-email-archives` Storage bucket with owner-scoped RLS, separate from the legacy case-documents bucket. Document metadata is registered in both `mio_documents` and the existing App catalog. Download/preview explicitly loads the private bucket. Saved receipts are user-scoped, not a firm-wide deduplication index.

A completed first save queues an editable six-minute billing proposal; it never posts time automatically. Pending reply/move work for the same source email, matter and day is enriched with `save to client file`, retaining its billing ID and edited time/rate. Previously approved billing is not changed. Repeat saves add no billing proposal. Saving a sent message is available through Browse folders / Sent Items. Saving is explicit; it is not silently triggered by moving or sending an email.

Validation uses synthetic messages and mocked destinations, including PDF text extraction, deterministic PDF bytes, duplicate moves/copies, continuing chains, interrupted registration, retry reuse, billing merge, and UI partial failures. No client emails are archived or billed for testing.
