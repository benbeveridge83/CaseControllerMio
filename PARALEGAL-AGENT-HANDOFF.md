# Mio AI Paralegal — Development Handoff (Phase 2)

Branch: `feature/paralegal-phase2-20261205`
Latest commit: `aa993db` (see `git log --oneline`)

## What this branch contains

A central, model-independent AI Paralegal agent layered on top of Mio's existing
Need-to-Set, email, calendar, Microsoft Graph, litigation-party, and court-records
infrastructure. It is a single agent (not per-page chatbots) that can call any
registered tool, including the Court Records tools, via a provider abstraction
that targets Vercel AI Gateway (Claude by default; OpenAI/DeepSeek supported by
the same model-identifier convention).

## Architecture (key files)

### Agent orchestration (new this session)
- `lib/paralegal/registry.js` — unified tool registry (17 tools: 9 paralegal +
  8 court). `createToolRegistry()` + `defaultToolRegistry`. Tools can be
  registered at runtime without rebuilding the agent.
- `lib/paralegal/providers.js` — provider abstraction. `resolveModel`,
  `resolveConfig`, `assertConfidentiality` (allowlist; blocks unsafe fallback),
  `toAnthropicTools`, `buildAnthropicRequest`, `parseAnthropicResponse`,
  `describeConfig` (secret-free status). Default model `anthropic/claude-sonnet-5.5`.
- `lib/paralegal/agent.js` — the model-driven tool-calling loop. Multi-step,
  per-call timeouts, bounded retries, step/request/token limits, idempotency
  de-dupe, and untrusted-data isolation (tool results returned as data).
- `lib/paralegal/context.js` — `buildAgentContext({ user, req, body })` merges the
  paralegal and court tool contexts (same stores used by the individual routes).
- `api/paralegal/agent.js` — `POST /api/paralegal/agent` runs the loop.
- `api/paralegal/provider-status.js` — `GET /api/paralegal/provider-status` returns
  a secret-free config summary for settings/diagnostics.

### Existing (preserved)
- `lib/paralegal/tools.js` (9 paralegal tools) + `lib/court/tools.js` (8 court tools).
- `api/paralegal.js` (ask/calendar/email/formspree), `api/paralegal/actions.js`,
  `api/paralegal/status.js`, `api/court/index.js`.
- `lib/paralegal/claude.js` (single-shot read-only chat; still used by `/api/paralegal`).
- Court: `lib/court/{credentialStore,portalRegistry,parties,partyWrite,filings,
  retrievals,monitoring,adapter,computerUseAdapter,tools}.js`.
- Computer Use (new): `lib/court/computerUse.js` (computer_20250124 tool + actions),
  `lib/court/browserDriver.js` (Playwright driver with domain allowlist),
  `lib/court/computerUseLoop.js` (Claude drives the browser),
  `lib/court/sandboxDriver.js` (Vercel Sandbox provisioning + private-network/metadata
  blocking + spending limits), `lib/court/computerUseRoute.js` (route). Demo page at
  `public/synthetic-court.html`. Testing panel at `src/paralegal/ComputerUsePanel.jsx`.
  Real remote operation requires the Vercel Sandbox (see account config below).
- OneDrive tools (new): `lib/paralegal/onedriveTools.js` (find/list/search schemas
  + dispatcher; Graph-backed implementation injected).
- Frontend: `src/paralegal/{ParalegalPanel,CourtPortals,court-client,paralegal-actions-client,
  OutlookConnect,ParalegalStatus,ActionHistory,EmailReview}.jsx`.
- Frontend (new this session): `src/paralegal/ParalegalDashboard.jsx` (central agent
  dashboard + voice STT/TTS + Stop), `src/paralegal/agent-client.js` (unified
  `/api/paralegal/agent` + provider-status client). Wired into Mio navigation as
  the `paralegal` page (`#paralegal`) and in `appPages`.

### Migrations
- `supabase/migrations/20261205100000_paralegal_actions_v1.sql`
- `supabase/migrations/20261205110000_court_records_v1.sql`
- `supabase/migrations/20261205120000_court_monitoring_v1.sql`
- `supabase/migrations/20261205130000_paralegal_authz_v1.sql` (staff gate + service-role monitoring)
- `supabase/migrations/consolidated_paralegal_court.sql` (4 steps, transaction-wrapped)
- `supabase/migrations/verify_paralegal_court_rls.sql` (independent RLS verification)

All are idempotent (create if not exists / drop policy if exists / guarded seed)
and wrapped with explicit grants (`revoke … from public, anon, authenticated`;
`grant … to authenticated`/`service_role`). The portals seed uses canonical
county names and normalizes any earlier short-name rows via guarded UPDATE
(preserving portal ids and credentials). A DB-level `is_firm_staff()` function
mirrors the server-side staff gate, and docket monitoring is service-role only
so client-portal accounts cannot create monitoring jobs via the database API.


## Environment variables (server-side only)

- `AI_GATEWAY_API_KEY` — AI Gateway auth. **LIVE: confirmed working in Preview
  (~1330ms latency for `anthropic/claude-sonnet-5.5`).** Takes precedence over OIDC.
- OIDC via `OIDC_TOKEN_URL` — runtime-injected by Vercel when OIDC is enabled; the
  code fetches the token at runtime (mirrors `@vercel/oidc`'s `getVercelOidcToken`).
- `ANTHROPIC_API_KEY` — optional direct Anthropic fallback.
- `PARALEGAL_DATA_MODE` — `synthetic` (default) redacts client matter names before
  the model sees them; set `live` only after confidentiality is verified.
- `AI_ZERO_DATA_RETENTION=true` — client-side gate that requires an approved
  provider (allowlist). The actual ZDR toggle is configured on the AI Gateway
  model in the Vercel dashboard.
- `PARALEGAL_MAX_TOKENS`, `PARALEGAL_MAX_STEPS`, `PARALEGAL_MAX_REQUESTS`,
  `PARALEGAL_REQUEST_TIMEOUT_MS` — spending/latency limits.
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` — as existing.
- `COURT_CREDENTIAL_ENCRYPTION_KEY` — AES-256-GCM key for court credentials
  (required; no service-role fallback). Set via Vercel env; never commit it.

## Tests

```
node --test tests/paralegal*.test.mjs tests/court*.test.mjs tests/computer-use.test.mjs tests/credential-store.test.mjs tests/filing-storage.test.mjs tests/sandbox-driver.test.mjs   # 131 tests green
npm run build                                                                                                                         # succeeds
```

Key test files: `tests/paralegal-agent.test.mjs` (orchestration/loop),
`tests/paralegal-migrations.test.mjs` (RLS/grant security),
`tests/court-records.test.mjs`, `tests/court-write.test.mjs`.

CI: `.github/workflows/paralegal-preview-check.yml` (node --check + tests + build).

## Remaining work (priority order)

1. **Verify OIDC/Gateway live** — ✅ DONE: `AI_GATEWAY_API_KEY` works in Preview
   (`anthropic/claude-sonnet-5.5`, ~1330ms). OIDC via `OIDC_TOKEN_URL` is also
   implemented as a fallback path.
2. **Real county adapters / Computer Use** — `lib/court/computerUseAdapter.js` is
   a gated seam; real retrieval needs portal credentials + automation approval.
3. **Frontend**: model selector under settings, central dashboard, matter-dashboard
   "Retrieve docket" button, mobile voice interaction.
4. **Filing save-to-folder + register** — dedupe/metadata exist (`lib/court/filings.js`);
   the actual document write into Mio's matter folders/filings needs the existing
   document/filing storage model.
5. **Scheduled monitoring cron** — config store + table exist; the Vercel cron
   runner (respecting per-portal rate limits and fee approval) is not yet built.
6. **Need-to-Set reflection** — advancing the workflow step after a verified
   action needs the cloud-state write path verified against live data.
7. **Concurrency protection** for party writes (older proposal must not overwrite
   newer user edits) — currently propose/apply is review-gated but not revision-tagged.

## Account configuration requiring the user

1. Apply the three migrations to Supabase (project `vnnkxqpyndidnjbrbywz`),
   then run `supabase/migrations/verify_paralegal_court_rls.sql`.
2. Re-consent Outlook for `Mail.Send` (if still required).
3. Confirm AI Gateway OIDC is reachable from the Preview function.
4. Approve each county portal's automation policy before enabling Computer Use.
5. Approve the AI provider's zero-data-retention/no-training posture before any
   real client data is sent (see `CONFIDENTIAL_PROVIDERS` allowlist).

## Decisions made (no user input)

- One central agent + registry (not per-page agents).
- Anthropic via AI Gateway is the default; OpenAI/DeepSeek are allowed but the
  confidentiality allowlist currently only approves `anthropic`.
- Synthetic court adapter stays the default until real portals are approved.
- Party writes are proposal→approval→apply (review-gated), never auto-applied.

