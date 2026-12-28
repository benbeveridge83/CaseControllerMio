// Independent quotation validation against the ORIGINATING pages/chunks.
//
// A brief quote must match the text of the specific page(s) it cites (or, when no
// page is cited, the pages of the chunk it came from) — including OCR-merged pages.
// This prevents a quote from being "validated" against an unrelated page.

import type { ArgumentResult } from './types.ts';
import type { OcrDocument } from './ocr.ts';

function normalize(s: unknown): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

export interface QuoteValidation {
  brief_quote_valid: boolean;
  opinion_quote_valid: boolean;
}

export function validateQuotes(
  arg: ArgumentResult,
  doc: OcrDocument,
  opinionText: string,
  chunkPages?: number[],
): QuoteValidation {
  const briefQ = normalize(arg.brief_quote);
  // Originating pages: the cited pages, falling back to the chunk's pages.
  const origin = arg.brief_pdf_pages.length ? arg.brief_pdf_pages : (chunkPages ?? []);
  let briefValid = false;
  if (briefQ.length >= 20 && origin.length) {
    briefValid = origin.some((n) => {
      const p = doc.pages.find((x) => x.pageNumber === n);
      return p ? normalize(p.text).includes(briefQ) : false;
    });
  }

  const opinionQ = normalize(arg.opinion_quote);
  const opinionValid = opinionQ.length >= 20 && normalize(opinionText).includes(opinionQ);

  return { brief_quote_valid: briefValid, opinion_quote_valid: opinionValid };
}
