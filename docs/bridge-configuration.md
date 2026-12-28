# Bridge job interface — configuration & acceptance criteria

The Bridge is a runtime-independent wrapper around the argument-classification
worker (source: `supabase/functions/mio-argument-backfill/index.ts` at commit
`faffbef`). It decouples the job lifecycle (input → progress → result → receipt)
from the Supabase / DeepSeek / OCR adapters so it can be exercised locally with
mocks and no secrets.

## Configuration (names only — values are never inspected by the Bridge)

| Env / config field | Purpose | Fail-closed check |
|---|---|---|
| `SUPABASE_URL` | Target database URL | hostname must equal `vnnkxqpyndidnjbrbywz.supabase.co` |
| Supabase credential (presence flag) | DB access | `MISSING_SUPABASE_CREDENTIAL` if absent |
| Gateway credential (presence flag) | AI Gateway (`AI_GATEWAY_API_KEY` or Vercel OIDC) | `MISSING_GATEWAY_CREDENTIAL` if absent |
| `OCR_SERVICE_URL` | OCR endpoint | `OCR_REQUIRED` only when a scanned PDF is encountered |
| `MODEL` | `deepseek/deepseek-v4.1-flash-1214` | n/a |
| `MAX_SOURCE_CHARS` | 400000 per-source cap | `SOURCE_TOO_LARGE` above cap (no silent truncation) |
| `MAX_OUTPUT_TOKENS` | 8000 | model call limit |
| `REASONING_EFFORT` | `low` | n/a |
| Budget fields | `maxCostUsd`, `maxTokens`, `maxChunks`, `maxSeconds` | `BUDGET_EXCEEDED` / `TIMEOUT` |

The Bridge receives **credential-presence booleans**, never the values. It fails
closed before any network/model work when the DB host is wrong or a credential is
missing.

## Acceptance criteria

1. Wrong `SUPABASE_URL` host → job fails with `DB_MISMATCH`, zero adapter calls.
2. Missing Supabase or gateway credential → `MISSING_*_CREDENTIAL`, zero adapter calls.
3. Scanned PDF (blank pages) with no OCR → `OCR_REQUIRED`; with OCR → per-page text
   merged with page numbers preserved and quotation validation sees real pages.
4. Oversized brief → page-bounded chunking (≤ `maxChunks`), each chunk classified
   against the full opinion, then deduplicated and independently reviewed.
5. Budget/time exceeded → `BUDGET_EXCEEDED` / `TIMEOUT` (fail closed, no partial save).
6. Cancellation → `CANCELLED`; no further adapter calls.
7. Every completed job returns a `BridgeReceipt` (tokens, est. cost, elapsed, chunks,
   OCR pages, quote-valid count) and stages arguments as `verification_status='candidate'`.

## Local bridge modules

| File | Responsibility |
|---|---|
| `lib/bridge/types.ts` | Job interface types (input/progress/result/error/cancel/budget/receipt) |
| `lib/bridge/config.ts` | Fail-closed config guard (DB host + credential presence) |
| `lib/bridge/ocr.ts` | OCR page-text contract (page text, hashes, numbering, gaps) |
| `lib/bridge/chunk.ts` | Overlapping, bounded chunking |
| `lib/bridge/dedup.ts` | Conservative semantic deduplication |
| `lib/bridge/quote.ts` | Quote validation against originating pages/chunks |
| `lib/bridge/adapters.ts` | Adapter interfaces (Supabase / DeepSeek / OCR) |
| `lib/bridge/mocks.ts` | Deterministic in-memory mocks |
| `lib/bridge/run.ts` | Characterization pipeline (fetch → OCR → chunk → classify → review → dedup → quote-validate → receipt) |

## Review notes (resolved)

- **400k cap → bounded processing.** `MAX_SOURCE_CHARS` is now a *soft* chunking
  threshold, not a truncation point. `chunkDocument` keeps splitting past 400k and
  only raises `SOURCE_TOO_LARGE` when the hard `maxChunks` budget is exceeded —
  bounded, never silent truncation.

- **Chunk coverage → overlapping chunks.** `chunkDocument` backs up `overlapPages`
  pages at each chunk head so a contention straddling a page boundary keeps its
  context in both chunks.

- **Semantic deduplication → conservative.** `conservativeDedup` merges only
  near-duplicates (token Jaccard ≥ 0.85) that also agree on `treatment`,
  `ruling_appellate_disposition`, `merits_review` and `decisional_effect`, so
  distinct arguments and differing outcomes are never collapsed.

- **Independent brief-evidence review → originating pages/chunks.** `validateQuotes`
  checks a brief quote against its *cited* pages (falling back to its chunk's pages),
  including OCR-merged pages, instead of any page.

## Acceptance criteria (updated)

1. Wrong `SUPABASE_URL` host → `DB_MISMATCH`, zero adapter calls.
2. Missing credential → `MISSING_*_CREDENTIAL`, zero adapter calls.
3. Scanned PDF → OCR per-page text merged with page numbers; gaps reported.
4. Oversized brief → overlapping chunks (≤ `maxChunks`); beyond budget → `SOURCE_TOO_LARGE`.
5. Near-duplicate arguments → merged conservatively; distinct preserved.
6. Quote validated only against its originating page/chunk (incl. OCR).
7. Budget/time exceeded → `BUDGET_EXCEEDED`/`TIMEOUT`; cancellation → `CANCELLED`;
   interruption → retryable `MODEL_FAILED`.
8. Receipt + `verification_status='candidate'` on completion.

## Open defects & unverified checks (for separate test verification)

- **Unverified execution** — the `.ts` bridge modules and `.mjs` test were not run
  (no terminal). They require `node --experimental-strip-types tests/bridge.integration.test.mjs`
  (Node ≥ 23) or `deno check` / a TS compile to confirm type-correctness.
- **Overlap is fixed-count, not section-aware** — page-count overlap mitigates
  boundary splits, but section/issue-heading boundary detection would be stronger.
- **Semantic dedup uses token Jaccard** — now gated on treatment, disposition,
  merits_review and decisional_effect (conservative), but embedding-based
  similarity would still be more precise.
