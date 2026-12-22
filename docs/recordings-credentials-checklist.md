# Recordings Integration — Credentials & Configuration Checklist

Everything below runs on **synthetic data** until you authorize live connections.
Do not send any of these via chat, email, or Git — enter them in the Vercel /
Supabase dashboards or the in-app Connections screen.

## 1. Supabase (schema)

- Apply `supabase/migrations/20261222000000_recordings_v1.sql`.
- Then run `supabase/migrations/verify_recordings_rls.sql` (should print "passed").
- Ensure the `mio_microsoft_tokens` table (from the existing Microsoft migration)
  exists, so OneDrive archival can use the stored delegated token.

## 2. Vercel environment variables

| Name | Purpose | Notes |
| --- | --- | --- |
| `SUPABASE_URL` | existing | already set |
| `SUPABASE_SERVICE_ROLE_KEY` | server writes | already set; never expose to the browser |
| `SUPABASE_ANON_KEY` | existing | already set |
| `CRON_SECRET` | gate the `/api/recordings/sync` cron | create a long random string; Vercel sends it as `Authorization: Bearer <CRON_SECRET>` |
| `AI_GATEWAY_API_KEY` | semantic transcript prediction | existing; used by `createSemanticCompleter` |
| `ANTHROPIC_API_KEY` | optional direct fallback | blocked when `AI_ZERO_DATA_RETENTION=true` |
| `AI_ZERO_DATA_RETENTION` | `true` to enforce gateway-only routing | recommended for confidential data |
| `MICROSOFT_CLIENT_ID` / `SECRET` / `REDIRECT_URI` / `TENANT` / `MICROSOFT_OAUTH_STATE_SECRET` | OneDrive archival | existing Microsoft OAuth; reuse the existing Graph app |
| `PLAUD_*` / `SANGOMA_*` | **none yet** | live adapters are not built; see below |

## 3. PLAUD (owner)

- Confirm **Personal vs Team** workspace (Team workspace files are unavailable to
  the read-oriented MCP/CLI).
- Provide one **non-confidential test recording**.
- Perform the supported **MCP/CLI browser sign-in/authorization** on a managed
  machine. No consumer API key is assumed — wait for the supported flow.
- Advanced "PLAUD Embedded" capture is a **separate gated phase** (vendor partner
  approval + mobile SDK); do not rebind existing hardware.

## 4. Sangoma PBXact (owner)

- Provide the **admin portal URL**, **hosted vs on-premises**, **edition/version**.
- Confirm the **API module**, **CDR GraphQL module**, and **Call Recording** are
  enabled on this subscription.
- Provide the **list of extensions/DIDs** to record (family law + PI lines).
- Create **restricted read-only OAuth credentials/scopes** for CDR + recordings.
- Confirm a **supported authenticated audio export/offload** method (a recording
  filename is not a download endpoint).
- Submit the suggested vendor support question from the handoff spec if needed.
- Do **not** expose the PBX admin port publicly or use FTP/broad admin tokens.

## 5. OneDrive (owner)

- Confirm the existing Microsoft connection is **writable** for a test matter
  folder (`Matters/<matterName>/Communications/Recordings`).
- Reconnect if token errors arise (the existing OAuth flow).

## 6. AI provider (owner)

- Select the approved **transcription/AI provider** and confirm its **data
  retention / no-training / confidentiality** terms before live transcript use.
- Reuse the existing AI Gateway if appropriate.

## 7. Recording/consent policy (owner, before live PBX enablement)

- Approve the firm's recording/consent policy, retention, opt-out/pause, and
  announcement settings. Texas one-party consent (Penal Code 16.02(c)(4)) and
  Opinion 575 permit undisclosed lawyer recording with conditions, but interstate
  calls may require stricter consent. This is a **firm-controlled legal decision**.

## 8. Go-live gates

- All recordings tests green (`node --test tests/recordings-*.test.mjs`).
- Live PLAUD/Sangoma connectors are **not yet implemented** — they are the next
  phase and require the credentials above plus a synthetic end-to-end call test.
- No real PBX recording is enabled and no privileged live content is synced until
  you explicitly approve.
