// Conservative semantic deduplication.
//
// Merges only arguments that are BOTH near-duplicates (high token Jaccard on the
// normalized argument text) AND agree on treatment, appellate disposition, merits
// review, decisional effect, legal basis, factual predicate (trial ruling),
// challenged rulings, and requested relief. Distinct arguments — differing in any
// of these identity dimensions — are never merged, so a rejected contention is
// never collapsed into an accepted one and two different issues are never combined.

import type { ArgumentResult } from './types.ts';

function normalize(s: unknown): string {
  return String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function tokens(s: string): Set<string> {
  return new Set(s.split(/\s+/).filter(Boolean));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export interface DedupResult {
  kept: ArgumentResult[];
  mergedCount: number;
}

function sameStringSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.every((v, i) => v === sb[i]);
}

export function conservativeDedup(args: ArgumentResult[], threshold = 0.85): DedupResult {
  const kept: ArgumentResult[] = [];
  let mergedCount = 0;
  for (const a of args) {
    let merged = false;
    for (const k of kept) {
      // Hard gates: never merge across differing disposition, treatment, merits
      // review, decisional effect, legal basis, factual predicate, challenged
      // rulings, or requested relief — these are distinct arguments, and Jaccard
      // alone would otherwise collapse them (a false positive).
      if (
        a.treatment !== k.treatment ||
        a.ruling_appellate_disposition !== k.ruling_appellate_disposition ||
        a.merits_review !== k.merits_review ||
        a.decisional_effect !== k.decisional_effect ||
        a.legal_basis !== k.legal_basis ||
        a.trial_ruling !== k.trial_ruling ||
        a.relief_requested !== k.relief_requested ||
        !sameStringSet(a.existing_ruling_keys, k.existing_ruling_keys)
      ) continue;
      const sim = jaccard(tokens(normalize(a.argument_text)), tokens(normalize(k.argument_text)));
      if (sim >= threshold) {
        k.brief_pdf_pages = [...new Set([...k.brief_pdf_pages, ...a.brief_pdf_pages])].sort((x, y) => x - y);
        k.existing_ruling_keys = [...new Set([...k.existing_ruling_keys, ...a.existing_ruling_keys])];
        merged = true;
        mergedCount++;
        break;
      }
    }
    if (!merged) {
      kept.push({ ...a, brief_pdf_pages: [...a.brief_pdf_pages], existing_ruling_keys: [...a.existing_ruling_keys] });
    }
  }
  return { kept, mergedCount };
}
