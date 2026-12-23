# PLAUD Integration — CLI Bridge (real)

PLAUD exposes personal recordings via a supported **CLI** (`@plaud-ai/cli`) that
does browser OAuth and talks to `https://platform.plaud.ai/developer/api`. There
is no public API key. Mio integrates via a **managed-worker CLI bridge**: a
locked-down machine runs the CLI, holds the OAuth tokens locally, and Mio's server
reads the CLI output. PLAUD is **read-only** (no initiate/edit) and does **not**
publish a caller number.

## Architecture

```
Mio (Vercel) ── /api/recordings* ──> worker (plaud CLI) ──> platform.plaud.ai/developer/api
                                       ^ ~/.plaud/tokens.json (OAuth, worker-only)
```

Mio stores **no PLAUD tokens**; it only records connection status. Tokens stay in
`~/.plaud/tokens.json` on the worker and are refreshed by the CLI.

## Setup (worker)

1. Install Node.js ≥ 20 and the CLI: `npm install -g @plaud-ai/cli`
2. Run `plaud login` — it prints a URL; open it, sign in to PLAUD, click **Authorize**.
3. Verify with `plaud me` and `plaud files`.

## Enabling Mio

Set these Vercel env vars (server-side only):
- `PLAUD_ENABLED=1`
- `PLAUD_CLI_PATH=plaud` (or the absolute path to the CLI on the worker)

Without these, Mio uses the synthetic mock adapter. The Connections → Recordings
screen shows the live PLAUD connection status (`/api/recordings/plaud-status`).

## What Mio calls

| Mio action | CLI command |
| --- | --- |
| health / status | `plaud me` |
| list recent | `plaud files --page-size 50` |
| details | `plaud file <id>` |
| transcript | `plaud transcript <id>` |
| summary | `plaud summary <id>` |
| audio (24h URL) | `plaud audio <id>` |

Mapping: recording `id` → sourceRecordingId, `name` → title, `start_at`/`created_at`
→ startedAt, `duration` → durationSec. Transcripts are normalized into timestamped
segments. Caller number is left **Unknown** (PLAUD does not provide one).

## Authorization (when to notify me)

You only need to authorize **once**, on the worker: run `plaud login` and click
**Authorize** in the browser. Notify me when that is done and I'll have you run a
synthetic end-to-end sync against one non-confidential test recording.

## Automatic synchronization

`/api/recordings/sync` (manual) and the Vercel cron `/api/recordings/sync`
(`*/10 * * * *`, CRON_SECRET-gated) run the incremental sync: list → dedupe →
enrich transcript/summary → predict matter → persist suggestions. Duplicate
prevention uses the stable `(provider, accountKey, sourceRecordingId)` identity.
