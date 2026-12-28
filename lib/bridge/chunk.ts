// Overlapping, bounded document chunking.
//
// Chunks overlap across page boundaries so a contention that happens to straddle
// a split keeps its surrounding context. Processing continues past the source
// ceiling (e.g. 400k chars) by chunking — it is bounded by `maxChunks`, never
// silently truncated: exceeding the hard chunk budget raises SOURCE_TOO_LARGE.

import type { OcrDocument } from './ocr.ts';

export interface Chunk {
  index: number;
  /** 1-based page numbers in this chunk (may overlap with neighbours). */
  pages: number[];
  /** Concatenated "[p.N]\ntext" blocks. */
  text: string;
  size: number;
}

export function pageText(doc: OcrDocument, n: number): string {
  return doc.pages.find((p) => p.pageNumber === n)?.text ?? '';
}

/**
 * Build overlapping chunks. `overlapPages` pages are repeated at the head of each
 * subsequent chunk so cross-boundary arguments keep their context.
 */
export function chunkDocument(
  doc: OcrDocument,
  maxCharsPerChunk: number,
  overlapPages: number,
  maxChunks: number,
): Chunk[] {
  const sorted = [...doc.pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const chunks: Chunk[] = [];
  let startIdx = 0;

  while (startIdx < sorted.length) {
    if (chunks.length >= maxChunks) {
      const unprocessed = sorted.slice(startIdx).map((p) => p.pageNumber);
      throw new Error(
        'SOURCE_TOO_LARGE: exceeds ' + maxChunks + ' chunks (bounded, not truncated); unprocessed pages: ' +
          (unprocessed.length ? unprocessed.join(',') : 'none'),
      );
    }
    const begin = Math.max(0, startIdx - overlapPages);
    const pages: number[] = [];
    let len = 0;
    let end = begin;
    while (end < sorted.length) {
      const p = sorted[end];
      const seg = '[p.' + p.pageNumber + ']\n' + p.text;
      if (pages.length && len + seg.length > maxCharsPerChunk) break;
      pages.push(p.pageNumber);
      len += seg.length;
      end++;
    }
    if (!pages.length) break; // defensive: a single page larger than the chunk size
    chunks.push({
      index: chunks.length,
      pages,
      text: pages.map((n) => '[p.' + n + ']\n' + pageText(doc, n)).join('\n'),
      size: len,
    });
    if (end >= sorted.length) break;
    startIdx = end;
  }
  return chunks;
}
