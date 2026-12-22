# Connecting PLAUD & Sangoma — Step-by-Step

Everything runs on **synthetic data** today. These steps are the exact actions you
(and your firm admin) take to enable the live connectors. **Never send credentials
via chat, email, or Git** — enter them in the Vercel/Supabase dashboards or the
in-app Connections screen.

## A. PLAUD (Personal account)

PLAUD's MCP/CLI is **read-oriented**: it lists your recordings, returns timestamped
transcripts and summaries, and issues temporary audio download links. It cannot
initiate recordings or edit transcripts. There is **no consumer API key** for the
ordinary account — you authenticate via a browser sign-in.

1. Confirm your account is a **Personal** workspace (Team workspace files are not
   exposed to the MCP/CLI).
2. On a managed machine with Node.js, install the PLAUD CLI:
   `npm install -g @plaud/plaud-cli` (verify the exact package name against
   https://docs.plaud.ai/plaud-mcp-cli/cli).
3. Run the CLI login command (e.g. `plaud login`) and complete the **browser
   sign-in/authorization** with your PLAUD account. This stores a refresh token
   locally — keep that machine secure and authorized by the firm.
4. Verify with `plaud list` (or the documented "list recordings" command). Confirm
   it returns one of your **non-confidential test recordings** with its title,
   date, duration, transcript, and an audio download link.
5. Record the **account identifier / workspace** and confirm the refresh token
   location for the background bridge.
6. If unattended background auth is not supported by the CLI, use a **securely
   managed local worker** (a locked-down machine or approved bridge) that runs the
   CLI and exposes read-only results to Mio. Do not embed the CLI token in the repo.

Mio's adapter (`lib/recordings/plaudAdapter.js`) is currently a mock. When you
supply the CLI/bridge, I wire the real transport behind the same interface. PLAUD
does not publish a caller number — the inbox shows "Unknown" unless a number is
correlated or entered by you.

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
| `PLAUD_*` (CLI/bridge) | managed worker | no consumer API key assumed |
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
