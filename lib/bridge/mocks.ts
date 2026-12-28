// Deterministic mock adapters for synthetic integration tests.
// No network, no secrets, no external actions. Each mock records its calls so
// tests can assert coverage, chunking, OCR and failure behavior.

import type { SupabaseAdapter, DeepSeekAdapter, OcrAdapter } from './adapters.ts';
import { OcrError, type OcrRequest, type OcrResponse } from './ocr.ts';

export interface MockSupabaseOptions {
  /** opinion bodies keyed by opinionId. */
  opinions?: Record<string, string>;
  /** docket/opinion linkage that should pass. */
  validLinkages?: Set<string>;
  /** brief embedded page maps keyed by sourceUrl. */
  briefs?: Record<string, Map<number, string>>;
  briefSha256?: string;
  briefPageCount?: number;
}

export function mockSupabase(opts: MockSupabaseOptions = {}): SupabaseAdapter & { calls: string[] } {
  const opinions = opts.opinions ?? {};
  const valid = opts.validLinkages ?? new Set<string>();
  const briefs = opts.briefs ?? {};
  const calls: string[] = [];
  return {
    calls,
    async fetchOpinion(docketNo, opinionId) {
      calls.push(`fetchOpinion:${docketNo}:${opinionId}`);
      return opinions[opinionId] != null ? { body: opinions[opinionId] } : null;
    },
    async verifyLinkage(docketNo, opinionId) {
      calls.push(`verifyLinkage:${docketNo}:${opinionId}`);
      return valid.has(`${docketNo}:${opinionId}`);
    },
    async fetchBrief(sourceUrl) {
      calls.push(`fetchBrief:${sourceUrl}`);
      const pages = briefs[sourceUrl] ?? new Map();
      const pageCount = opts.briefPageCount ?? Math.max(0, ...[...pages.keys()]);
      return { pages, retrievedSha256: opts.briefSha256 ?? '', actualPageCount: pageCount };
    },
  };
}

export interface MockDeepSeekOptions {
  /** Deterministic per-input responses. When absent, returns an empty argument list. */
  reply?: (system: string, input: string) => string;
  /** Optional fixed token counts. */
  tokens?: { in: number; out: number };
}

export function mockDeepSeek(opts: MockDeepSeekOptions = {}): DeepSeekAdapter & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async chat(system, input, signal) {
      signal.throwIfCancelled();
      calls.push(`chat:${system.length}:${input.length}`);
      const text = opts.reply ? opts.reply(system, input) : '{"arguments":[]}';
      return { text, inputTokens: opts.tokens?.in ?? 0, outputTokens: opts.tokens?.out ?? 0 };
    },
  };
}

export interface MockOcrOptions {
  /** Map of page number -> text. */
  pages?: Record<string, string>;
  /** Throw to simulate OCR failure. */
  fail?: boolean;
  /** When fail is true, whether the failure is transient (default) or permanent. */
  failRetryable?: boolean;
}

export function mockOcr(opts: MockOcrOptions = {}): OcrAdapter & { calls: OcrRequest[] } {
  const calls: OcrRequest[] = [];
  return {
    calls,
    async extract(req, signal) {
      signal.throwIfCancelled();
      calls.push(req);
      if (opts.fail) throw new OcrError('OCR_FAILED', opts.failRetryable ?? true);
      return { pages: opts.pages ?? {} };
    },
  };
}
