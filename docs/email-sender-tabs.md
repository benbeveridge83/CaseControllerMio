# Email sender tabs — December 8, 2026

Added From clients and From opposing counsel beside the existing email views. These filter the actual From address; clients/counsel in To or Cc do not qualify. Opposing parties themselves, appointees, and the firm's own addresses do not count as opposing counsel.

Contacts come from joined client records plus the current matter extra-info state used by Litigation Parties by Matter. Assigned opposing attorneys can resolve through Attorney Directory IDs. Passing these existing app states prevents the self-contained dashboard query from missing locally/cloud-managed matter contacts.

The tabs retain mailbox/matter filters, row selection, Move to Read, and Time. No new mailbox permission or schema is required. Unrecognized sender addresses remain available in the existing views; the tab help points to the client or litigation-party record to add missing email addresses.

Validation: 13 focused sender, mount and mounted email UI tests pass, including client and opposing-counsel tab switching, recipient-only exclusion, directory-backed counsel, firm-address exclusion, and retained row actions. Production build passes.
