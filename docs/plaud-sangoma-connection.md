# Connecting PLAUD & Sangoma — Step-by-Step

Everything runs on **synthetic data** today. These steps are the exact actions you
(and your firm admin) take to enable the live connectors. **Never send credentials
via chat, email, or Git** — enter them in the Vercel/Supabase dashboards or the
in-app Connections screen.

## A. PLAUD (Personal account) — direct MCP OAuth (verified)

PLAUD's MCP is **read-oriented**: it lists recordings, returns timestamped
transcripts and summaries, and issues temporary audio download links. There is no
consumer API key — Mio authenticates via **OAuth 2.1 (Authorization Code + PKCE)**
against `https://mcp.plaud.ai`, which publishes a standard OAuth discovery document
and a dynamic client registration endpoint (RFC 7591).

**Verified against the live endpoints:**
- Discovery metadata is real: `/authorize`, `/token`, `/revoke`, `/register`.
- Dynamic client registration succeeds (HTTP 201) and returns a `client_id`.
- The only accepted scope is `recordingInfo` (the old `files-all` placeholder was wrong).
- The authorize endpoint 302-redirects to PLAUD's consent page with the registered
  `client_id`, then returns `code` + `state` to Mio's callback.

To connect: deploy the branch to a Vercel Preview, set `RECORDINGS_ENC_KEY`
(base64-encoded 32-byte key), then **Connections → Recordings → Connect PLAUD**.
Full steps and the callback URL are in `docs/plaud-mcp-connection.md`.

**Fallback (if PLAUD rejects a client registration):** the Railway worker
(`worker/plaud-worker/`) runs the PLAUD CLI in the cloud and is authorized inside
the container with `railway ssh` → `plaud login`. It lives on
`feature/recordings-integration`; see `docs/plaud-worker.md` there.

PLAUD does not publish a caller number — the inbox shows "Unknown" unless a number
is correlated or entered by you.

## B. Sangoma PBXact

1. Open the PBXact **admin portal** and note: hosted vs on-premises, **edition and
   version**, and your administrator access.
2. Confirm these are enabled on your plan:
   - **API module** (admin → API / PBX API).
   - **CDR module + GraphQL** (admin → CDR Module GraphQL APIs).
   - **Call Recording** and **Call Recording Reports**.
3. Configure the IVR (Digital Receptionist):
   - Press **1 → Personal Injury**: forward to **832-221-1998**; no-answer after ~3
     rings (≈18 s) → the dedicated **PI voicemail box**.
   - Press **2 → Family Law**: keep the existing telephone + voicemail routing.
4. Create **restricted read-only OAuth credentials** for CDR + recordings (least
   privilege). Do **not** expose the admin port publicly or use FTP/broad admin tokens.
5. In the GraphQL explorer, verify these CDR fields on a synthetic test call:
   `uniqueid, linkedid, calldate, clid, src, dst, did, duration, billsec,
   disposition, recordingfile` (and how voicemail is indicated).
6. Confirm a **supported authenticated audio export/offload** method (a
   `recordingfile` name is not a download endpoint). If vendor help is needed, send
   the suggested support question from the original handoff spec.
7. Provide the **list of extensions/DIDs** to record (the PI line + the Family Law
   line(s)), plus recording **retention** and **consent/announcement** settings.
   Enable recording only after the firm's consent policy is approved and a
   synthetic inbound + outbound call test passes.

Mio's adapter (`lib/recordings/sangomaAdapter.js`) is currently a mock that maps
DID → department (`SANGOMA_ROUTING` in `lib/recordings/fixtures.js`). When you
supply the OAuth scopes + export method, I wire the real CDR/GraphQL + audio
transport behind the same interface.

## C. OneDrive & AI (unchanged)

- OneDrive: verify the existing Microsoft connection is writable for a test matter
  folder (`Matters/<name>/Communications/Recordings`); reconnect on token errors.
- AI: select the approved transcription/AI provider and confirm data-retention /
  no-training terms before live transcript analysis.

## D. Credentials checklist (server-side only)

| Name | Where | Notes |
| --- | --- | --- |
| `RECORDINGS_ENC_KEY` | Vercel env | base64 32-byte key (required for PLAUD OAuth state + token encryption) |
| `PLAUD_MCP_CLIENT_ID` | Vercel env (optional) | pin a registered PLAUD client; Mio auto-registers if unset |
| `PLAUD_MCP_REDIRECT_URI` | Vercel env (optional) | defaults to `https://<host>/api/plaud/callback` |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | Vercel env | encrypted PLAUD token storage (existing) |
| `PLAUD_WORKER_URL` / `PLAUD_WORKER_SECRET` | Vercel env (fallback) | Railway worker — optional fallback to direct MCP |
| Sangoma OAuth client id/secret + scopes | Vercel env | read-only CDR + recordings |
| Sangoma audio export URL/credentials | Vercel env | authenticated offload |
| `MICROSOFT_CLIENT_ID/SECRET/…` | Vercel env | existing |
| `AI_GATEWAY_API_KEY` | Vercel env | existing |
| `CRON_SECRET` | Vercel env | gate `/api/recordings/sync` |

## E. Go-live gates

- Apply the deny-by-default migrations (see `deny-default-migration-plan.md`).
- Run `verify_department_rls.sql` + `verify_deny_default_rls.sql`.
- Wire the real adapters, then run a synthetic inbound + outbound + voicemail test.
- Confirm the PI-only colleague sees PI, not Family Law, across the dashboard, AI
  search, and accounting. **Do not enable live recording until approved.**
