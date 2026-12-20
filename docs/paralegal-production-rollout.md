# Mio AI Paralegal — Production Rollout Plan (Pilot)

Status: **PREPARED, NOT DEPLOYED.** Do not enable production until the attorney
explicitly authorizes it. This document is the controlled-pilot playbook.

## 1. Current state

- Branch `feature/paralegal-phase2-20261205` (`HEAD 673d243`), fully committed and pushed.
- Isolated testing verified end-to-end: 244 unit tests, 9/9 live DB/API E2E,
  11/11 conversational E2E (simulated), 6/6 browser UI E2E, and 8/8 real-Claude
  acceptance against the deployed Preview via `vercel curl`.
- The agent **fails closed** to the isolated testing project
  (`gcsqcaxmcayhbtacdnmz`). A non-testing Supabase URL is rejected unless the
  pilot is explicitly enabled (below).

## 2. Emergency disable control (kill switch)

The pilot is **disabled by default** and can be stopped instantly by an
environment change (no database write required):

- `PARALEGAL_PRODUCTION_ENABLED` — only `"true"` allows a non-testing URL.
  Removing it (or setting `false`) immediately returns `503 The Paralegal pilot
  is not enabled for this environment.` to every paralegal request.

This is the single emergency-disable lever. A Vercel redeploy with the flag
unset (or removed) kills the pilot within one deploy.

## 3. Attorney-only pilot

- `requireParalegalUser` already restricts access to `@beveridgelawfirm.com`.
- `PARALEGAL_PILOT_ATTORNEYS` (comma-separated emails) further restricts the
  pilot to an explicit allowlist. When unset, all firm staff are allowed
  (backward compatible); when set, only those attorneys are authorized.

## 4. Confidentiality / zero-data-retention enforcement

- `AI_ZERO_DATA_RETENTION=true` is **required** for any non-testing URL, and the
  provider must be in `CONFIDENTIAL_PROVIDERS` (currently `anthropic` only).
- The agent loop refuses a non-confidential provider when zero-retention is
  required (`PROVIDER_CONFIDENTIALITY_REJECTED`), and never silently falls back.
- `PARALEGAL_DATA_MODE` defaults to `synthetic` (snapshot redaction + real-record
  tool blocking). Switch to `live` only after confidentiality is confirmed.

## 5. Testing-isolation safeguards (verified)

- `isTestingSupabase()` performs **exact-hostname** matching against
  `gcsqcaxmcayhbtacdnmz.supabase.co`; lookalike hosts are rejected.
- `isSafeTestingMode()` defaults ON for the testing branch, stubbing Outlook,
  OneDrive, court, and formspree sends so no real external account is contacted.
- Matter-level authorization (`assertMatterAccess`) verifies the requesting user
  is firm staff, not merely that a matter id exists.
- The production pilot path is a **separate, explicit** opt-in; there is no code
  path that silently switches from testing to production.

## 6. Integration points (prepared)

- **Matters / Need to Set** — `need_to_set_list`/`detail` read the client
  snapshot; synthetic fixtures fall back to the testing matters.
- **Outlook / email** — approval-gated review cards (`mio_paralegal_reviews` with
  `approved`/`approved_at`); the agent prepares but cannot approve or send.
- **OneDrive** — wired to `onedriveTools.js` (Graph-backed, token-gated).
- **Calendar** — Mio `calendar_events` (Supabase), not an external service.
- **Billing** — matter-scoped proposed activities; attorney-gated approval posts
  a single idempotent entry.
- **Notifications** — formspree route + nav badge + Billing/Weekly-Billing banners.

## 7. Rollback plan

1. **Emergency stop:** set `PARALEGAL_PRODUCTION_ENABLED=false` (or remove it)
   and redeploy. All paralegal endpoints immediately return `503`.
2. **Data rollback:** paralegal data lives in `mio_paralegal_*` tables plus the
   `mio_billing_entries` rows posted on approval. No production records outside
   these tables are mutated. Delete pilot-created rows by `origin`/`classification='paralegal_agent'`
   if a full purge is required.
3. **Code rollback:** the pilot gate is additive and self-contained
   (`lib/paralegal/pilotGate.js` + a few lines in `api/paralegal.js`/`auth.js`);
   reverting the pilot commit restores fail-closed-only behavior.
4. **Confidentiality:** no confidential client data is ever persisted by the
   agent itself; it is only read from Mio and sent to the allowlisted provider
   when `PARALEGAL_DATA_MODE=live` is explicitly set.

## 8. Branch reconciliation (pending, requires care)

- Feature branch is **54 commits ahead** of `origin/main`; `origin/main` is
  **67 commits ahead** (held funds, financial reports, invoice downloads, etc.).
- Files changed on **both** branches (conflict-prone): `api/paralegal.js`,
  `api/email/dashboard.js`, `lib/email/graphMail.js`,
  `lib/paralegal/microsoft/graph.js`, `src/paralegal/ParalegalPanel.jsx`,
  `vercel.json`. `api/paralegal.js`/`ParalegalPanel.jsx` overlap because a
  parallel paralegal port exists on `main`.
- Recommended sequence (do not run blind): commit or stash the unrelated working-
  tree WIP (email dashboard / discovery relief — preserved in `stash@{0}`), then
  `git merge origin/main`, resolve conflicts file-by-file (preserve the Phase-2
  agent implementation in `api/paralegal.js` and `ParalegalPanel.jsx`), and run
  the full suite + `npm run build` before committing.
