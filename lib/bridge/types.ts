// Runtime-independent Bridge job interface.
//
// The Bridge wraps one appellate-brief argument-classification job in a
// transport-neutral contract: structured inputs, progress, results, errors,
// cancellation, budgets and receipts. Adapters (Supabase, DeepSeek, OCR) are
// injected so the same job logic runs on the edge runtime or in a local worker
// against mocks. It must never depend on `Deno`, `process`, or any runtime globals.

export type JobPhase =
  | 'queued'
  | 'fetching'
  | 'ocr'
  | 'classifying'
  | 'reviewing'
  | 'saving'
  | 'done'
  | 'cancelled'
  | 'failed';

export type JobStatus = 'completed' | 'partial' | 'failed' | 'cancelled';

export interface PriorRuling {
  issue_key: string;
  challenged_ruling: string;
  trial_action: string;
  appellate_disposition: string;
}

export interface BridgeBudget {
  /** Hard cap on estimated spend (USD). Exceeded -> job fails closed with BUDGET_EXCEEDED. */
  maxCostUsd: number;
  /** Hard cap on cumulative model tokens. Exceeded -> BUDGET_EXCEEDED. */
  maxTokens: number;
  /** Hard cap on brief chunks. Exceeded -> SOURCE_TOO_LARGE (never silent truncation). */
  maxChunks: number;
  /** Wall-clock cap in seconds. Exceeded -> TIMEOUT. */
  maxSeconds: number;
}

export interface BridgeJobInput {
  jobId: string;
  mediaVersionId: string;
  docketNo: string;
  opinionId: string;
  sourceUrl: string;
  expectedSha256: string | null;
  expectedPageCount: number | null;
  priorRulings: PriorRuling[];
  model: string;
  budget: BridgeBudget;
}

export interface BridgeProgress {
  jobId: string;
  phase: JobPhase;
  stage?: string;
  completedChunks?: number;
  totalChunks?: number;
  inputTokens?: number;
  outputTokens?: number;
  estCostUsd?: number;
  updatedAt: string; // ISO-8601 UTC
}

export interface BridgeError {
  jobId: string;
  code:
    | 'INVALID_INPUT'
    | 'DB_MISMATCH'
    | 'MISSING_SUPABASE_CREDENTIAL'
    | 'MISSING_GATEWAY_CREDENTIAL'
    | 'PDF_CHECKSUM_MISMATCH'
    | 'PDF_PAGE_COUNT_MISMATCH'
    | 'OCR_REQUIRED'
    | 'OCR_FAILED'
    | 'SOURCE_TOO_LARGE'
    | 'MODEL_FAILED'
    | 'UNKNOWN_MODEL_PRICING'
    | 'BUDGET_EXCEEDED'
    | 'TIMEOUT'
    | 'CANCELLED'
    | 'SAVE_FAILED';
  message: string;
  retryable: boolean;
}

export interface ArgumentResult {
  argument_key: string;
  existing_ruling_keys: string[];
  brief_issue_label: string;
  argument_text: string;
  legal_basis: string;
  trial_ruling: string;
  relief_requested: string;
  ruling_appellate_disposition: string;
  treatment: string;
  merits_review: string;
  decisional_effect: string;
  explanation: string;
  brief_pdf_pages: number[];
  brief_quote: string | null;
  opinion_quote: string | null;
  brief_quote_valid: boolean;
  opinion_quote_valid: boolean;
  confidence: 'green' | 'yellow' | 'orange' | 'red' | 'unassessed';
  verification_status: 'candidate' | 'verified' | 'rejected';
}

export interface CoverageReport {
  /** Physical pages in the source PDF. */
  totalPages: number;
  /** Pages actually present in the processed document. */
  processedPages: number;
  /** Pages recovered via OCR (source 'ocr'). */
  ocrRecoveredPages: number;
  /** Page numbers expected but absent (coverage gaps). */
  unresolvedPages: number[];
  /** Page numbers present but below the 20-char text threshold. */
  blankPages: number[];
  /** Number of chunks processed. */
  chunks: number;
  /** Human-readable reasons the job is partial rather than completed. */
  partialReasons: string[];
}

export interface BridgeReceipt {
  jobId: string;
  model: string;
  status: JobStatus;
  inputTokens: number;
  outputTokens: number;
  estCostUsd: number;
  costStatus: 'zero' | 'estimated' | 'unknown';
  elapsedMs: number;
  chunks: number;
  ocrPages: number;
  totalArguments: number;
  quoteValidCount: number;
  coverage?: CoverageReport;
  startedAt: string;
  finishedAt: string;
}

export interface BridgeJobResult {
  jobId: string;
  status: JobStatus;
  arguments: ArgumentResult[];
  coverageNote: string;
  receipt: BridgeReceipt;
  error?: BridgeError;
}

export interface CancellationSignal {
  readonly cancelled: boolean;
  readonly reason?: string;
  throwIfCancelled(): void;
}

export interface ProgressSink {
  (p: BridgeProgress): void;
}

export type BridgeRun = (input: BridgeJobInput) => Promise<BridgeJobResult>;
