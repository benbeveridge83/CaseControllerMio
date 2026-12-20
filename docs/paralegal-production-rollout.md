# Mio AI Paralegal — Production Rollout Plan (Pilot)

Status: **PREPARED, NOT DEPLOYED.** Do not enable production until the attorney
explicitly authorizes it. This document is the controlled-pilot playbook.

## 1. Current state

- Integration branch `feature/paralegal-integration-20261220` (`HEAD 2c158c1`),
  fully committed and pushed. It contains the complete merge of `origin/main`
  plus the Phase-2 Paralegal agent and the production pilot hardening below.
- Reconciliation complete: `origin/main` is fully merged (0 commits behind) and
  the branch is 58 commits ahead (the Paralegal work + 2 reconciliation commits).
- Isolated testing verified end-to-end on the integration branch: build passes,
  154/154 Paralegal+related unit tests (3 skip), 9/9 live DB/API E2E, 11/11
  conversational E2E, and 8/8 real-Claude acceptance against the deployed
  Preview via `vercel curl`.
- The agent **fails closed** to the isolated testing project
  (`gcsqcaxmcayhbtacdnmz`). A non-testing Supabase URL is rejected unless every
  production condition below is satisfied.

## 2. Emergency disable control (kill switch)

The pilot is **disabled by default** and can be stopped instantly without any
database write, and (new) via a DB-backed flag that needs no redeploy:

- `PARALEGAL_PRODUCTION_ENABLED` — only `"true"` allows a non-testing URL.
  Removing it (or setting `false`) immediately returns `503 The Paralegal pilot
  is not enabled for this environment.` to every paralegal request.
- **DB-backed disable (no redeploy):** `mio_paralegal_pilot_state.disabled`.
  Run `update public.mio_paralegal_pilot_state set disabled = true, disabled_at = now() where id = true;`
  to stop the pilot immediately; the server re-reads this row on every request.
  Re-enable with `update public.mio_paralegal_pilot_state set disabled = false, disabled_at = null where id = true;`.
  A read failure fails closed (blocked).

## 3. Attorney-only pilot (mandatory)

- `requireParalegalUser` restricts access to `@beveridgelawfirm.com`.
- `PARALEGAL_PILOT_ATTORNEYS` (comma-separated emails) is **mandatory for
  production**. An empty/unset allowlist fails closed (`503 The Paralegal pilot
  requires a configured attorney allowlist…`). In the testing branch the
  allowlist remains optional (firm-staff gate still applies).

## 4. Confidentiality / zero-data-retention enforcement (verified)

- `AI_ZERO_DATA_RETENTION=true` is **required**, the provider must be in
  `CONFIDENTIAL_PROVIDERS` (currently `anthropic`), **and** the resolved auth must
  be AI Gateway-only (`gateway_api_key` or `oidc`). Direct-provider fallback is
  rejected (`GATEWAY_REQUIRED`) and `resolveAuth` refuses the `direct` mode
  whenever zero-retention is required — the flag and the provider name are not
  trusted alone.
- The agent loop refuses a non-confidential provider
  (`PROVIDER_CONFIDENTIALITY_REJECTED`), and never silently falls back.
- `PARALEGAL_DATA_MODE` defaults to `synthetic` (snapshot redaction + real-record
  tool blocking). Switch to `live` only after confidentiality is confirmed.
- **Exact production database restriction:** the resolved Supabase URL must
  precisely match `PARALEGAL_PRODUCTION_SUPABASE_URL` (empty = no production
  target authorized, fail closed).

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

## 8. Branch reconciliation (complete)

- Reconciliation completed on `feature/paralegal-integration-20261220`
  (`b51dfe0` merge + `2c158c1` hardening). `origin/main` is fully merged with the
  Phase-2 Paralegal agent preserved.
- Conflicts resolved: `api/paralegal.js` (Phase-2 dispatch + `texas_research`),
  `api/email/dashboard.js` and `lib/email/graphMail.js` (took main's superset),
  `lib/paralegal/microsoft/graph.js` (main's send-mail signature + Phase-2
  OneDrive helpers), `src/paralegal/ParalegalPanel.jsx` (Phase-2 panel + Texas
  Research mode), `vercel.json` (auto-merged).
- Unrelated email-dashboard / discovery-relief WIP remains preserved in
  `stash@{0}` and is not part of this branch.
