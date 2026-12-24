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
2. Deploy the persistent **Railway worker** (`worker/plaud-worker/`) — full steps in
   `docs/plaud-worker.md`. This runs the PLAUD CLI in the cloud so sync continues
   when your computer is off.
3. Authorize once: open a shell into the Railway container and run `plaud login`,
   then complete the **browser sign-in/authorization** with your PLAUD account.
   Tokens persist on the Railway volume; Mio never stores them.
4. Verify with `plaud me` and `plaud files` that one of your **non-confidential
   test recordings** is listed with its title, date, duration, transcript, and audio.
5. Set the Vercel env vars `PLAUD_WORKER_URL` + `PLAUD_WORKER_SECRET` (see the doc).

Mio's adapter (`lib/recordings/plaudAdapter.js`) is real when the worker is
configured, and is otherwise **disabled (never mock) in production** via
`lib/recordings/providerMode.js`. PLAUD does not publish a caller number — the inbox
shows "Unknown" unless a number is correlated or entered by you.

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
| `PLAUD_WORKER_URL` / `PLAUD_WORKER_SECRET` | Vercel env | point to the Railway worker |
| Railway `PLAUD_WORKER_SECRET` + volume | Railway | worker auth + token persistence |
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
