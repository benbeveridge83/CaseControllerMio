# Mio AI Paralegal — Production Activation Checklist & Rollback Plan

**Status: PREPARED, NOT ACTIVATED.** Do not complete the activation steps below
until the attorney explicitly authorizes it. This is the single source of truth
for turning the Paralegal pilot on and for turning it back off.

Integration branch: `feature/paralegal-integration-20261220` (pushed). Production
is **not** deployed, **no** confidential client data has been transmitted, and the
production database has **not** been changed.

> Preview verification note: the integration branch is deployed against the
> isolated testing database (`gcsqcaxmcayhbtacdnmz`), with the production pilot
> restricted to `ben@beveridgelawfirm.com` when activated.

---

## Part A — Pre-activation verification (all complete)

| Check | Result |
|---|---|
| Branch reconciliation (main fully merged, Phase-2 agent preserved) | ✅ complete |
| Build (`npm run build`) | ✅ passes |
| Paralegal + related unit tests | ✅ 162 pass / 0 fail / 3 skip |
| Live DB/API E2E (isolated testing DB) | ✅ 9/9 |
| Conversational E2E (isolated testing DB) | ✅ 11/11 |
| Real-Claude acceptance (deployed Preview) | ✅ 8/8 |
| Fail-closed kill switch (env flag + DB-backed, missing record fails closed) | ✅ |
| Mandatory attorney allowlist (fails closed when empty) | ✅ |
| Gateway-only zero-data-retention (direct-provider fallback blocked) | ✅ |
| Exact production DB restriction | ✅ |
| Disabling the Paralegal does not disable Texas Research / formspree notifications | ✅ |
| Billing: matter recognition, per-matter proposals, approval gate, idempotent posting to `mio_billing_entries` | ✅ |

## Part B — Activate (in order, after authorization)

1. **Apply migrations** (in dependency order — see `docs/paralegal-migrations-checklist.md`):
   the 13 paralegal migrations plus verify `public.mio_billing_entries` already exists.
   Migrations 8/9/10 (Texas Research) are not idempotent; apply once through the
   Supabase migration runner.

2. **Set production environment variables** (Vercel → Project Settings → Environment Variables → **Production**):
   - `PARALEGAL_PRODUCTION_ENABLED=true` (kill switch — the master on/off)
   - `PARALEGAL_PILOT_ATTORNEYS=<comma-separated attorney emails>` (mandatory, non-empty)
   - `PARALEGAL_PRODUCTION_SUPABASE_URL=https://<production-project-ref>.supabase.co` (exact)
   - `AI_ZERO_DATA_RETENTION=true`
   - `AI_GATEWAY_API_KEY=<gateway key>` (or rely on Vercel OIDC — do **not** set a direct `ANTHROPIC_API_KEY` fallback)
   - `PARALEGAL_DATA_MODE=live` (only after confidentiality is confirmed)
   - `SUPABASE_SERVICE_ROLE_KEY=<production service role>` (for the kill-switch read + server writes)

3. **Deploy** the integration branch (merge to `main` and deploy, or deploy the branch directly).

4. **Post-deploy verification**:
   - `GET /api/paralegal/status` returns `200` with `{ ai: true, outlook: …, database: true }`.
   - `GET /api/paralegal/connection_test` returns `authMode` = `gateway_api_key`/`oidc` and `confidentialityApproved: true`.
   - `SELECT disabled FROM public.mio_paralegal_pilot_state WHERE id = true;` → `false`.
   - A non-allowlisted firm-staff account receives `403`; an empty allowlist returns `503`.

## Part C — Emergency disable (no redeploy)

```sql
update public.mio_paralegal_pilot_state
set disabled = true, disabled_at = now()
where id = true;
```

All production `/api/paralegal/*` requests immediately return `503 The Paralegal
pilot has been administratively disabled.` — no Vercel redeploy required. (Texas
Research and formspree notifications keep working.) The env-flag kill switch
(`PARALEGAL_PRODUCTION_ENABLED=false` + redeploy) remains as a second lever.

Re-enable: `update public.mio_paralegal_pilot_state set disabled = false, disabled_at = null where id = true;`

## Part D — Rollback plan

1. **Emergency stop** — DB-backed disable (Part C) or `PARALEGAL_PRODUCTION_ENABLED=false`.
2. **Data rollback** — Paralegal data lives only in `mio_paralegal_*` tables plus
   `mio_billing_entries` rows posted on approval (idempotent `paralegal:<activityId>`
   keys). Nothing else in production is mutated. Purge by
   `classification='paralegal_agent'` / `source='paralegal_billing_activity'` if a
   full wipe is required.
3. **Code rollback** — the pilot gate is additive and self-contained
   (`lib/paralegal/pilotGate.js`, `api/paralegal.js`, `lib/paralegal/auth.js`,
   `lib/paralegal/claude.js`, `lib/paralegal/providers.js`). Reverting the pilot
   commits restores fail-closed-only behavior; independent Mio features are
   untouched because the gate is scoped off them.
4. **Confidentiality** — the agent never persists confidential case data itself;
   it only reads from Mio and sends to the allowlisted gateway provider when
   `PARALEGAL_DATA_MODE=live` is set.
