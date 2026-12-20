# Mio AI Paralegal — Acceptance Checklist

Consolidated status of the Paralegal feature set against the original Phase 2
handoff and subsequent requirements. Legend: ✅ done, 🔶 done-but-needs-account/approval, ⛔ blocked on user credentials/approval.

## 1. Core agent

- ✅ Model-independent tool registry (23 tools: 12 paralegal + 8 court + 3 OneDrive), duplicate-safe.
- ✅ Provider abstraction (Anthropic via Vercel AI Gateway default; OpenAI/DeepSeek supported; confidentiality allowlist).
- ✅ Multi-step tool-calling loop (timeouts, retries, step/request/token limits, idempotent de-dupe, untrusted-data isolation).
- ✅ Synthetic data mode (default): real-record tools blocked; snapshots replaced with placeholders; PII redaction.
- ✅ Read-only `/api/paralegal` (ask) + `/api/paralegal?action=agent` (loop).
- 🔶 AI Gateway OIDC/gateway key — confirmed live in Preview (prior session); requires the Preview env vars.

## 2. Tool families

- ✅ Need-to-Set: `need_to_set_list` / `need_to_set_detail`; controller + snapshot normalization.
- ✅ Email: `email_search` / `email_prepare` / `email_send` / `email_reject` (approval-gated) / `incoming_read`.
- ✅ Calendar: `calendar_create` / `calendar_update` (Mio's own `calendar_events`, not Graph).
- ✅ Court Records: `court_portal_list`, `court_docket_retrieve`, `court_filing_download`, `court_parties_extract` / `apply` (review-gated), `court_monitoring_list` / `save` / `remove`. Synthetic adapter default.
- ✅ OneDrive: `onedrive_find_matter_folder` / `onedrive_list_folder` / `onedrive_search_documents` (now wired to the agent context).
- ✅ Work tracking: assignments, matter subtasks, proposed billing activities, follow-ups, reminders (`set_reminder` / `due_reminders`).
- 🔶 Real county adapters / Computer Use / OneDrive / Outlook `Mail.Send` — code paths exist; need portal credentials, Vercel Sandbox, and Outlook re-consent.

## 3. Persistence

- ✅ Assignments, subtasks, billing proposals, approvals, follow-ups, and reminders persist via `mio_paralegal_*` tables (Supabase-backed when service role configured; in-memory fallback).
- ✅ Billing approval posts a single idempotent entry (`paralegal:<id>`) — no duplicates.
- ✅ Persistence round-trip tests (fresh tracker instance re-reads) + E2E persistence test.

## 4. Authorization & safety

- ✅ `requireParalegalUser` restricts to `@beveridgelawfirm.com` (firm staff).
- ✅ Matter-level authorization: `assertMatterAccess(db, matterId, user)` verifies the requesting user is firm staff, not just that the matter id exists (service role was insufficient).
- ✅ DB-level `is_firm_staff()` gate + service-role-only monitoring.
- ✅ Safe testing mode (`PARALEGAL_SAFE_TESTING_MODE`, defaults ON for the testing branch): suppresses real email/Outlook/OneDrive; court is synthetic.
- ✅ Fail-closed: the API refuses any Supabase URL that is not the isolated testing branch.

## 5. Frontend

- ✅ Central `ParalegalDashboard` (agent dashboard + voice + Stop), `ParalegalPanel` (Need-to-Set), matter-scoped `MatterParalegalActivity` tab.
- ✅ Matter dashboard "Paralegal Activity" tab; nav badge + Billing page banner for pending billing reviews; Weekly Billing Review Workspace banner.
- 🔶 Model selector under settings, mobile voice interaction, matter-dashboard "Retrieve docket" button — pending (from handoff).

## 6. Integration / E2E

- ✅ Unit/behavior suites green: `tests/*.test.mjs` (237 pass / 0 fail / 3 skipped) + weekly-billing (34 pass).
- ✅ CI (`paralegal-preview-check.yml`) covers syntax + tests + build.
- 🔶 `tests/paralegal-e2e-integration.test.mjs` runs against the isolated testing branch when `SUPABASE_URL` (testing) + `SUPABASE_SERVICE_ROLE_KEY` are present (skips otherwise).
- ⛔ Live E2E run + password-rotation apply/verify require the testing-branch credentials (in Vercel Preview), not available to this environment.

## 7. Blocked on personal authorization / account access (consolidated)

1. **Apply + verify the synthetic staff password rotation** on the testing branch
   (`cd paralegal-testing-install && npx supabase db push --remote=gcsqcaxmcayhbtacdnmz`),
   then sign in as `paralegal.test@beveridgelawfirm.com` using `TESTING_PASSWORD.txt`.
2. **Run the live E2E integration** against the Preview (env vars are in Vercel).
3. **Approve/connect real integrations** (only if real data is desired):
   - Re-consent Outlook for `Mail.Send`.
   - OneDrive app registration + delegated consent.
   - Each county portal's automation policy (Computer Use) + `COURT_CREDENTIAL_ENCRYPTION_KEY`.
   - Vercel Sandbox for browser automation.
4. **Set `PARALEGAL_DATA_MODE=live`** only after confirming the AI provider's
   zero-data-retention/no-training posture (confidentiality allowlist currently approves `anthropic`).
