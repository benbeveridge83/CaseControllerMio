# PLAUD Integration — Persistent Cloud Worker

PLAUD exposes personal recordings via a supported **CLI** (`@plaud-ai/cli`) that
does browser OAuth against `https://platform.plaud.ai/developer/api`; there is no
public API key. Because Mio runs on **Vercel**, the CLI cannot run on a local
machine — it must run on a **persistent, cloud-hosted worker** so synchronization
continues when no local computer is on.

```
Mio (Vercel) ── HTTPS + X-Worker-Secret ──> plaud-worker (Fly.io/Railway/Render)
                                              ├─ @plaud-ai/cli
                                              └─ ~/.plaud/tokens.json (persistent volume)
                                                    └─ platform.plaud.ai/developer/api
```

Mio stores **no PLAUD tokens**; the worker holds them and refreshes them.

## Why not PLAUD's remote MCP OAuth directly?

`mcp.plaud.ai/mcp` is an MCP server intended for **AI-assistant MCP clients**
(Claude Web, ChatGPT, Perplexity). Its OAuth endpoints (authorization URL, token
URL, client registration/scopes) are **not documented for a server-to-server
client like Mio**, and the handoff forbids guessing endpoint names. The CLI is the
documented, supported path, so we run the CLI on our own worker.

## Deploy the worker (cloud-hosted)

`worker/plaud-worker/` is a minimal Node 20 HTTP service (no framework). Deploy it
to any always-on host with a **persistent volume** (for `~/.plaud/tokens.json`):

Fly.io (example):
```
cd worker/plaud-worker
fly launch --no-deploy
fly volumes create plaud_tokens --size 1
# mount the volume at /root/.plaud, set PLAUD_WORKER_SECRET, then:
fly deploy
```

Railway / Render / any container host: same Dockerfile; mount a volume at
`/root/.plaud`; set `PLAUD_WORKER_SECRET`.

## Authorize PLAUD (once)

On the worker host (after deploy), run the login once:

```
docker exec -it <container> plaud login     # or: fly ssh console, then `plaud login`
```

The CLI prints a URL. Open it in a browser, sign in to PLAUD, click **Authorize**.
The tokens are written to `~/.plaud/tokens.json` on the worker's volume and
refreshed automatically. **Tell me when this is done** and I'll run a synthetic
end-to-end sync.

## Connect Mio to the worker

Set these Vercel env vars (server-side only):

| Name | Value |
| --- | --- |
| `PLAUD_WORKER_URL` | e.g. `https://plaud-worker.fly.dev` |
| `PLAUD_WORKER_SECRET` | a long random string (same as the worker's `PLAUD_WORKER_SECRET`) |

The worker's endpoints (all require `X-Worker-Secret`):
`/health`, `/recordings`, `/recordings/:id`, `/recordings/:id/transcript`,
`/recordings/:id/summary`, `/recordings/:id/audio`.

## What Mio does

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
number stays **Unknown** (PLAUD does not provide one). Synchronization runs via
`/api/recordings/sync` (manual) and the Vercel cron (`*/10 * * * *`, CRON_SECRET).
