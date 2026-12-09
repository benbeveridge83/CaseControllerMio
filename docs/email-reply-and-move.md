# Reply and move original to Read — December 9, 2026

Ordinary Reply / Reply all now asks, after Outlook accepts Send, whether to move the original email to Read in its source mailbox or keep it in the current folder. New outbound emails have no original and do not get this prompt. Originals already in Read skip the move step.

Rows offer Reply and move to Read for a manual reply and Draft reply and move to Read for an automatically proposed reply; the reader also offers Reply all and move to Read. The composer identifies the combined action in its header and Send button. The suggested option retrieves the full original email and prepares an editable AI reply. The manual combined option starts without an AI suggestion. Separate draft sessions preserve each mode independently. Choosing either action only opens a draft: no move occurs on opening, drafting, saving, cancelling, rejected sending or an uncertain send outcome. The original moves only from the existing accepted-send callback.

The accepted reply creates one six-minute billing proposal. Its follow-up move runs with move-billing disabled, so neither the move nor move retries add another entry. Billing review appears after the move choice is resolved. Approval is still required before time is saved.

A failed move keeps the post-send dialog open for retry or Keep in current folder. It does not resend the reply. The dialog can show the existing Read-folder picker if multiple Read folders exist in that mailbox. The normal source-mailbox destination and move protections remain in use.

Validation covers keeping a normal replied email, no move before a send callback, combined source-mailbox movement, failure/retry without resend, and exactly one 0.1-hour proposal for the combined action. Email operations and billing writes are mocked in tests.

All 76 focused email/Microsoft checks pass, including suggested and manual combined replies, editable suggested text, rejected send, retrying a failed move, and one six-minute proposal per combined action.
