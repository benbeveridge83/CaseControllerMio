// Adapter interfaces. The Bridge depends only on these contracts; the edge
// function wires them to Supabase/DeepSeek/OCR, while tests wire them to mocks.

import type { BridgeJobInput, BridgeJobResult, BridgeProgress, CancellationSignal, ProgressSink } from './types.ts';
import type { OcrDocument, OcrRequest, OcrResponse } from './ocr.ts';

export interface BriefFetchResult {
  /** 1-based page number -> embedded (non-OCR) page text. */
  pages: Map<number, string>;
  retrievedSha256: string;
  actualPageCount: number;
}

export interface SupabaseAdapter {
  /** Fetch opinion body for a docket/opinion pair. Returns null when absent. */
  fetchOpinion(docketNo: string, opinionId: string): Promise<{ body: string } | null>;
  /** Verify the docket->opinion linkage (integrity). */
  verifyLinkage(docketNo: string, opinionId: string): Promise<boolean>;
  /** Fetch + extract the brief PDF's embedded text. */
  fetchBrief(
    sourceUrl: string,
    expectedSha256: string | null,
    expectedPageCount: number | null,
  ): Promise<BriefFetchResult>;
}

export interface DeepSeekAdapter {
  /** One chat-completion call. Returns parsed text + token usage. */
  chat(
    system: string,
    input: string,
    signal: CancellationSignal,
  ): Promise<{ text: string; inputTokens: number; outputTokens: number }>;
}

export interface OcrAdapter {
  extract(req: OcrRequest, signal: CancellationSignal): Promise<OcrResponse>;
}

export interface BridgeDeps {
  config: import('./config.ts').BridgeConfig;
  supabase: SupabaseAdapter;
  model: DeepSeekAdapter;
  ocr: OcrAdapter;
  onProgress: ProgressSink;
  now: () => number; // injectable clock (ms epoch)
  digest: (data: Uint8Array) => Promise<string>;
}

export interface Bridge {
  run(input: BridgeJobInput, signal: CancellationSignal): Promise<BridgeJobResult>;
}
