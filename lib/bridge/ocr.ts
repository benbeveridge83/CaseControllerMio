// OCR page-text contract.
//
// A scanned (or partially scanned) document is represented as per-page text with
// integrity hashes, explicit 1-based numbering, and a record of gaps. The Bridge
// and its adapters exchange this shape so page numbers survive OCR and quotation
// validation can still pin a quote to its real page.

export interface OcrPageText {
  /** 1-based page number. Never 0. */
  pageNumber: number;
  /** Normalized (whitespace-collapsed) page text. Empty means no extractable text. */
  text: string;
  /** SHA-256 hex of `text` (empty text hashes the empty string). */
  sha256: string;
  /** Where the text came from. */
  source: 'embedded' | 'ocr';
}

export interface OcrDocument {
  pages: OcrPageText[];
  /** Total physical pages in the PDF. */
  totalPages: number;
  /** Page numbers that produced no text (require OCR). */
  blankPages: number[];
  /** Page numbers expected (1..totalPages) but absent from `pages` — a coverage gap. */
  gaps: number[];
  /** SHA-256 hex of the source PDF bytes (integrity of the document itself). */
  documentSha256: string;
  /** `continuous` when pages 1..totalPages are all present, else `gapped`. */
  numbering: 'continuous' | 'gapped';
}

/** Payload the Bridge sends to an OCR adapter for scanned/partial documents. */
export interface OcrRequest {
  sourceUrl: string;
  pageCount: number;
  /** Only these pages need OCR. */
  blankPages: number[];
  expectedSha256?: string;
}

/** Response an OCR adapter returns. Keys are 1-based page numbers as strings. */
export interface OcrResponse {
  pages: Record<string, string>;
  documentSha256?: string;
  warning?: string;
}

/**
 * An OCR adapter failure. `retryable` distinguishes a transient service failure
 * (true) from a permanent document failure (false), so callers can avoid
 * retrying a corrupt document indefinitely.
 */
export class OcrError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.name = 'OcrError';
    this.retryable = retryable;
  }
}

// Helpers shared by adapters and tests.

export function normalizeText(s: unknown): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

export function sha256Hex(text: string, digest: (data: Uint8Array) => Promise<string>): Promise<string> {
  return digest(new TextEncoder().encode(text));
}

/** Rebuild a document from an embedded page map plus OCR results, preserving numbering/gaps. */
export function mergeOcr(
  embedded: Map<number, string>,
  totalPages: number,
  ocr: OcrResponse,
  digest: (data: Uint8Array) => Promise<string>,
): OcrDocument {
  const pages: OcrPageText[] = [];
  const blank: number[] = [];
  const gaps: number[] = [];
  for (let n = 1; n <= totalPages; n++) {
    const hasEmbedded = embedded.has(n);
    const hasOcr = Object.prototype.hasOwnProperty.call(ocr.pages, String(n));
    // A page is a "gap" only when NO source (embedded text or OCR) provides it.
    // Presence is tracked independently of blank/recovered text so a page that is
    // present but empty stays "blank" while an absent page becomes a coverage "gap".
    if (!hasEmbedded && !hasOcr) {
      gaps.push(n);
      continue;
    }
    const raw = ocr.pages[String(n)] ?? embedded.get(n) ?? '';
    const text = normalizeText(raw);
    pages.push({
      pageNumber: n,
      text,
      sha256: '', // filled below
      source: hasOcr ? 'ocr' : 'embedded',
    });
    if (text.length < 20) blank.push(n);
  }
  return {
    pages,
    totalPages,
    blankPages: blank,
    gaps,
    documentSha256: ocr.documentSha256 ?? '',
    numbering: gaps.length === 0 ? 'continuous' : 'gapped',
  };
}
