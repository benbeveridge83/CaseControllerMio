# PLAUD Integration — Persistent Cloud Worker (Railway)

PLAUD exposes personal recordings via a supported **CLI** (`@plaud-ai/cli`) that
does browser OAuth against `https://platform.plaud.ai/developer/api`; there is no
public API key. Because Mio runs on **Vercel**, the CLI cannot run on a local
machine — it must run on a **persistent, cloud-hosted worker** so sync continues
when no local computer is on. This deployment uses **Railway**.

```
Mio (Vercel) ── HTTPS + X-Worker-Secret ──> plaud-worker (Railway, always-on)
                                              ├─ @plaud-ai/cli
                                              └─ /root/.plaud/tokens.json (Railway volume)
```

Mio stores **no PLAUD tokens**; the worker holds and refreshes them.

## Why not PLAUD's remote MCP OAuth directly?

`mcp.plaud.ai/mcp` is an MCP server for **AI-assistant MCP clients** (Claude Web,
ChatGPT, Perplexity). Its OAuth endpoints (authorization URL, token URL, client
registration/scopes) are **not documented for a server-to-server client like Mio**,
and guessing endpoint names is off-limits. The CLI is the supported path, so we run
it on our own worker.

## Railway deployment (what I need from you)

`worker/plaud-worker/` builds via `Dockerfile` + `railway.json` (healthcheck path
`/healthz`). Steps you must perform in Railway (you need Owner/Admin on the team):

1. **Create service** — New Project → Deploy from GitHub (`benbeveridge83/CaseControllerMio`),
   Root Directory = `worker/plaud-worker`. (CLI: `railway init` then `railway up`.)
2. **Attach a persistent volume** — Service → Settings → Volumes → add `plaud-tokens`
   (1 GB) mounted at `/root/.plaud`. Without this, `plaud login` tokens are lost on redeploy.
3. **Set the secret** — Service → Variables → `PLAUD_WORKER_SECRET` (long random, e.g.
   `openssl rand -hex 32`). Keep out of Git.
4. **Generate a public domain** — Settings → Networking → Generate Domain (gives a
   `*.up.railway.app` HTTPS URL). Note the URL.
5. `PORT` is provided by Railway automatically.

### Authorize PLAUD (once)

1. Deploy the service. The image installs `@plaud-ai/cli` and starts `node index.js`.
2. Open a shell into the container (Railway dashboard → service → **Shell**, or CLI
   `railway shell`) and run:
   ```
   plaud login
   ```
3. The CLI prints a URL — open it in **your** browser, sign in to your PLAUD
   Personal workspace, click **Authorize**. Tokens land on the volume and auto-refresh.
4. Verify from the shell: `plaud me` and `plaud files` list your account + one
   non-confidential test recording.

## Connect Mio to the worker

Set these Vercel env vars (server-side, Production + Preview):

| Name | Value |
| --- | --- |
| `PLAUD_WORKER_URL` | Railway HTTPS URL, e.g. `https://plaud-worker-production.up.railway.app` |
| `PLAUD_WORKER_SECRET` | same value as the worker's `PLAUD_WORKER_SECRET` |

Data endpoints require `X-Worker-Secret`; `/healthz` is unauthenticated liveness.

| Mio action | Worker endpoint |
| --- | --- |
| status | `GET /health` |
| list recent | `GET /recordings` |
| details | `GET /recordings/:id` |
| transcript | `GET /recordings/:id/transcript` |
| summary | `GET /recordings/:id/summary` |
| audio (24h URL) | `GET /recordings/:id/audio` |

Recording `id` → sourceRecordingId; `name` → title; `start_at`/`created_at` →
startedAt; `duration` → durationSec; transcripts → timestamped segments; caller
number stays **Unknown**. Sync runs via `/api/recordings/sync` (cron `*/10 * * * *`,
CRON_SECRET) and manual sync.

## No silent synthetic fallback (strict mode)

`lib/recordings/providerMode.js` is the single gate. In strict mode (Vercel
`NODE_ENV=production`, or `RECORDINGS_STRICT=1`) a provider is **never** mock:

- **PLAUD** → `real` (worker/CLI configured) or `disabled` (not configured).
- **Sangoma** → `disabled` until its real connector is authorized.
- The cron handler blocks sync with a 503 if any provider would run mock in strict mode.
- `syncService.runSync` aborts (`PROVIDER_NOT_CONNECTED`) if a *real* provider's
  health check reports disconnected — a worker outage surfaces as an error, never
  as zero or synthetic recordings.

Synthetic fixtures exist **only** for non-production development and tests.

## Test with a non-confidential recording (before live sync)

1. Have exactly one non-confidential recording in PLAUD (verified in the shell above).
2. In Vercel **Preview** (not Production), set `PLAUD_WORKER_URL`/`PLAUD_WORKER_SECRET`,
   then **Connections → Recordings → Sync now**. Expect `plaud 1 new / 0 duplicate`.
3. Confirm the inbox shows only that recording (with transcript); no synthetic fixtures.
4. Only after this passes, enable Production env vars and the cron.

## First-use note

The CLI's exact `files`/`transcript`/`summary` JSON shape is assumed; confirm against
the real CLI output on first use and adjust `mapPlaudFileToRecording` /
`mapPlaudTranscriptToSegments` in `lib/recordings/plaudAdapter.js` if field names differ.
