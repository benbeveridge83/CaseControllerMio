# Read suggestions and direct folder browsing — December 8, 2026

## Problem and changes
Suggested for Read relied on narrow keyword rules, separate from the category classifier. It therefore missed ordinary no-action promotions and informational mail that ChatGPT recognized. Category classification also reviewed only an initial batch and incorrectly described remaining items as actively classifying.

- Added a separate batch AI reviewer (up to 20 emails per request). It uses sender name/address, subject, preview, and known matter matches to recommend high-confidence no-action mail with a reason. Explicit action requests, legal deadlines, payment failures, and security messages are excluded. Email data is treated as untrusted input. No messages move automatically.
- Broader fallback rules cover publisher updates, news, CLE offers, promotional questions/offers, ordinary confirmations, and acknowledgments. Regression examples include the user's LexisNexis, Law360, Rossdale CLE, SiriusXM, and QuickBooks examples.
- Read review runs automatically on opening Suggested for Read and has a Review emails again control. Results are cached separately per user and mailbox/message identity with a version and content fingerprint. Old category caches do not prevent Read review. AI errors/configuration gaps show fallback status and permit explicit retry.
- Added Browse folders: choose a mailbox, Inbox or another folder, expand subfolders, refresh, and load subsequent pages. It fetches the chosen folder directly, independently of dashboard folder settings and matter/category filters. Provider order is preserved (newest first); no category grouping is applied. Move to Read, selection and Time remain available.
- Folder pagination is restricted to Microsoft Graph and the selected mailbox/folder. Switching mailboxes invalidates stale responses. Folder messages remain separate from the dashboard's saved-source list.

## Validation
31 focused tests pass, including mounted AI-review display, folder browsing, subfolder expansion, pagination, stale-response suppression, screenshot-example promotions, action-message exclusions, AI fallback reporting, and mailbox-safe continuation links. Production build passes. OPENAI_API_KEY is configured for production; the reviewer defaults to gpt-4.1-mini and can be configured with OPENAI_EMAIL_REVIEW_MODEL. No live emails were moved during development.
