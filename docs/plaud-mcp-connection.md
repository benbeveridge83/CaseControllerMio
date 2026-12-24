# PLAUD — Direct MCP OAuth Connection (verified)

Mio connects to PLAUD directly via its hosted MCP server using **OAuth 2.1
(Authorization Code + PKCE)**. This is the primary path. The Railway CLI worker is
retained as a fallback (see bottom).

## Verified against the live endpoints (2026-12-23)

PLAUD publishes a standard OAuth discovery document:

```
GET https://mcp.plaud.ai/.well-known/oauth-authorization-server
→ authorization_endpoint: https://mcp.plaud.ai/authorize
→ token_endpoint:         https://mcp.plaud.ai/token
→ revocation_endpoint:    https://mcp.plaud.ai/revoke
→ registration_endpoint:  https://mcp.plaud.ai/register
→ code_challenge_methods_supported: ["S256"]
→ grant_types_supported: ["authorization_code", "refresh_token"]
```

Confirmed by live test:
- **Dynamic client registration works** (`POST /register`, RFC 7591) → HTTP 201,
  returns a self-describing `client_id` (a signed JWT encoding the redirect host).
  There is **no fixed third-party client_id** — each deployment registers its own.
- The **only accepted scope is `recordingInfo`** (the earlier `files-all`
  placeholder was wrong; it is silently normalized/ignored).
- With a registered `client_id`, `GET /authorize` 302-redirects to PLAUD's consent
  page (`web.plaud.ai/platform/oauth`) and returns `code` + `state` to Mio's
  callback.
- The hardcoded placeholder client_id (`client_9c501dad-…`) is **invalid** and has
  been removed. Registration is now performed at connect time and the returned
  `client_id` is carried through the signed `state` to the callback (no extra
  persistence).

## How it works (code)

- `lib/recordings/plaudMcp.js` — PKCE, `registerClient()`, `buildAuthorizationUrl`,
  token exchange/refresh/revoke, and the Streamable-HTTP MCP client.
- `lib/recordings/plaudConfig.js` — env-driven config (scope defaults to
  `recordingInfo`).
- `api/recordings.js` → `plaud_authorize` — registers the client (if no
  `PLAUD_MCP_CLIENT_ID` is set), builds the authorize URL, signs `{codeVerifier,
  clientId}` into `state`.
- `api/plaud/callback.js` — verifies `state`, recovers `clientId`, exchanges the
  code, stores tokens (AES-256-GCM) in `mio_provider_connections` (service-role).
- `lib/recordings/plaudRealAdapter.js` — maps MCP tools (`list_files`, `get_file`,
  `get_transcript`, `get_note`, `get_current_user`) to the canonical recording shape.

## Authorization steps (to get a working preview URL)

1. **Deploy the branch to a Vercel Preview** (do **not** promote to production).
   Note the preview hostname, e.g. `case-controller-mio-<hash>-<team>.vercel.app`.
2. **Set Preview env vars** (server-side only):
   - `RECORDINGS_ENC_KEY` — a base64-encoded **32-byte** key
     (`openssl rand -base64 32`). Required (fail-closed).
   - `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` — for encrypted token storage.
   - Optional: `PLAUD_MCP_REDIRECT_URI` (defaults to
     `https://<preview-host>/api/plaud/callback`), and `PLAUD_MCP_CLIENT_ID` to pin
     a previously registered client (otherwise Mio registers one on connect).
3. Open the Preview, sign in, go to **Connections → Recordings → Connect PLAUD**.
   The button returns `{ authorizeUrl }` and redirects to:
   `https://mcp.plaud.ai/authorize?client_id=<registered>&scope=recordingInfo&…`
4. Sign in to PLAUD and click **Authorize**. PLAUD redirects back to:
   `https://<preview-host>/api/plaud/callback?code=…&state=…`
   which exchanges the code and stores the tokens, then returns to `/?plaud=connected`.
5. **Test with one non-confidential recording**: Connections → Recordings →
   **Test PLAUD retrieval** (or Sync now). Confirm it lists only your real
   recording (with transcript) and no synthetic fixtures.

The authorization is dynamic — there is no single static URL; the URL is generated
per-connect with a fresh PKCE verifier and (unless pinned) a freshly registered
client_id. The callback redirect URI is the stable value:
`https://<preview-host>/api/plaud/callback`.

## Fallback — Railway worker (retained)

If PLAUD rejects a client registration (or browser OAuth is unsuitable), the
Railway worker remains the fallback and lives on `feature/recordings-integration`:
deploy `worker/plaud-worker/` to Railway, attach the `/root/.plaud` volume, set
`PLAUD_WORKER_SECRET`, then authorize **inside the container** with
`railway ssh` → `plaud login` → approve in browser. See `docs/plaud-worker.md` on
that branch.

## Side-effect note

A one-time **test client registration was created against the production redirect
host** (`case-controller-mio.vercel.app`) during verification. It is a harmless,
public client_id and is not used (production is not deployed). Production and each
Preview will register their own client_id automatically on first connect.
