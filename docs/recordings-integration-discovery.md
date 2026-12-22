# Unified Recordings Integration — Discovery & Implementation Notes

Branch: `feature/recordings-integration` (Phase A + service/data foundation).

## 1. What was discovered (repo inspection)

- **Frontend**: single React/Vite SPA (`src/App.jsx`, ~65k lines). Features are added
  via Vite plugin "mount" modules that do textual insertion into the running app
  (e.g. `mio-v331-email-dashboard.js`) and are registered in `vite.config.js`.
  Navigation uses a hash-router with `appPages`/`canOpenPage`; the AI Paralegal is
  wired via `registerMioNavigation`/`mioNavigation()` in `src/paralegal/mioNavigation.js`.
- **Backend**: Vercel serverless functions in `api/`, consolidated per-domain via
  `vercel.json` rewrites (`/api/<x>/<y>` → `/api/<x>.js?action=<y>`). Examples:
  `api/microsoft.js`, `api/paralegal.js`. Cron: `api/microsoft/sync.js`.
- **Authorization**: `requireParalegalUser(req)` (`lib/paralegal/auth.js`) verifies
  the Supabase session and enforces the `@beveridgelawfirm.com` staff gate + the
  attorney pilot allowlist. DB mirror: `public.is_firm_staff()` (created by
  `20261205130000_paralegal_authz_v1.sql`).
- **Database**: Supabase Postgres. Tables follow `mio_*` naming, RLS + explicit
  `revoke … from public, anon` / `grant … to authenticated|service_role`, and a
  `do $$ … $$` loop pattern for bulk policy/grants. Existing IDs: `matters.id uuid`
  (`cause_number`, `opposing_counsel`, `opposing_party`, `extra_info.litigation_parties`,
  `matter_type`, `is_active`), `clients(id, first_name, last_name, email, phone)`.
  Contacts are modeled as clients + litigation parties + `team_members` + `courts`;
  there is no single `contacts` table.
- **OneDrive/Microsoft**: `api/microsoft.js` + `lib/paralegal/microsoft/*`
  (OAuth, token store in `mio_microsoft_tokens` via service role, Graph client in
  `lib/paralegal/microsoft/graph.js`, OneDrive tools in `lib/paralegal/onedrive*.js`).
  Matter folder convention: `Matters/<matterName>`. `graph.js` has search/list/
  find/path/getContent but **no upload helper yet** (needed for audio archival).

## 2. What was implemented

| File | Purpose |
| --- | --- |
| `lib/recordings/providers.js` | Source-agnostic contract + `normalizeRecording`, `recordingDedupeKey`, `sha256Hex`, status/direction/provenance enums. |
| `lib/recordings/phones.js` | Phone normalization + exact/normalized comparison (caller ID is evidence, not identity). |
| `lib/recordings/fixtures.js` | Synthetic directory + PLAUD/Sangoma recordings + contacts covering every required scenario. |
| `lib/recordings/plaudAdapter.js` | Mock PLAUD adapter (read-oriented, no caller ID, no initiate/edit). |
| `lib/recordings/sangomaAdapter.js` | Mock PBXact adapter (CDR `uniqueid/linkedid/clid/src/dst/did/duration/billsec/disposition`, caller ID as evidence). |
| `lib/recordings/prediction.js` | Deterministic, explainable matter prediction (phone + cause-number + name/counsel evidence, confidence tiers, conflict flag, unknown outcome, unresolved participants) with an LLM seam. |
| `lib/recordings/store.js` | Service-role store: dedupe upsert, inbox/matter listing, assign/dismiss/defer, candidates, transcript search, audit. Lazy-loads the Supabase SDK. |
| `lib/recordings/tools.js` | AI Paralegal recordings tools (`recordings_search/get/segments`). |
| `api/recordings.js` | Consolidated handler (`status/sync/list/get/predict/assign/dismiss/defer/matter`). |
| `supabase/migrations/20261222000000_recordings_v1.sql` | 9 tables + indexes + RLS (staff select, service-role writes, secrets/tombstones service-role only). |
| `vercel.json` | Added `/api/recordings/*` rewrites. |

Registry (`lib/paralegal/registry.js`) and agent context (`lib/paralegal/context.js`)
now register/back the recordings tools; the registry tool count is **35**.

## 3. Provider adapter contract

`health()`, `listRecent({after})`, `getDetails(id)`, `getTranscript(id)`,
`getSummary(id)`, `getAudio(id)`, `supports`. Identity = `(org, provider, accountKey,
sourceRecordingId)`; never an expiring provider URL.

## 4. Configuration requests (owner actions — no secrets via chat/email/Git)

- **PLAUD**: confirm Personal vs Team workspace; provide one non-confidential test
  recording; perform the supported MCP/CLI browser sign-in/authorization. No consumer
  API key is assumed. Advanced Embedded capture is a separate gated future phase.
- **Sangoma PBXact**: confirm edition/version/plan; whether the API + CDR GraphQL +
  Call Recording modules are enabled; list of extensions/DIDs to record; restricted
  read-only OAuth/GraphQL scopes; a supported authenticated audio export/offload
  method. See the suggested owner support question in the handoff spec.
- **OneDrive**: verify the existing Microsoft connection is writable for a test
  matter folder; reconnect on token errors. Reuse the existing Graph app (do not
  create a new one).
- **AI**: select the approved transcription/AI provider and confirm server
  credentials + data-retention terms before any live transcript/AI activation.

## 5. Test status

`node --test tests/recordings-*.test.mjs tests/paralegal-agent.test.mjs` → **45 pass, 0 fail**.

A broader `tests/paralegal*.test.mjs` run shows 7 failures that are **pre-existing**
and unrelated to this work: `@supabase/supabase-js` v2.108's transitive `iceberg-js`
(missing `dist/index.mjs`) and `fdir` (named-export interop) break under Node's
native ESM loader. The recordings store avoids this by lazy-importing the SDK.

## 6. Remaining (later phases, not yet built)

- React UI: Recordings Inbox, playback/seek, clickable transcript, matter picker,
  participant editor, Connections > Recordings settings, matter-dashboard Recordings
  tab, in-matter microphone capture (Phase B/E).
- Real PLAUD + Sangoma connectors behind approved credentials (Phase D).
- OneDrive audio archival (needs a `graph.js` upload helper) + secure transcript
  indexing + task suggestions + billing (Phase C).
- Scheduled sync cron with a service-role auth path (Phase D).
- LLM semantic retrieval pass in `predictMatter` (seam `model` already present).

- **AI Paralegal registry**: `lib/paralegal/registry.js` (`createToolRegistry`),
  tool schemas in OpenAI function-calling shape, `dispatch*(name, args, ctx)`.
  Agent context is built in `lib/paralegal/context.js` with a `safe` (synthetic)
  mode that short-circuits external adapters.
