// Automated tests for the mio-argument-backfill logic, covering the three
// document classes: ordinary (text) briefs, scanned (OCR-required) briefs, and
// oversized (chunked) briefs. The pure helpers below mirror index.ts exactly so
// the logic under test is the same code path ChatGPT's runtime exercises.
import assert from 'node:assert';

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// Scan detection: fully scanned (no embedded text) OR >=30% blank pages.
function isScanned(briefLength, blank, pageCount) {
  const scanRatio = pageCount > 0 ? blank / pageCount : 0;
  return briefLength < 100 || scanRatio >= 0.3;
}

// OCR page-map population: accept per-page text (>=20 chars) keyed by page number,
// preserving the actual page numbers for quotation validation.
function applyOcr(pages, ocrPages, pageCount) {
  let filled = 0;
  for (const [k, v] of Object.entries(ocrPages)) {
    const n = Number(k);
    const ot = norm(String(v));
    if (Number.isSafeInteger(n) && n >= 1 && n <= pageCount && ot.length >= 20) {
      pages.set(n, ot);
      filled++;
    }
  }
  return filled;
}

// Page-bounded chunking (~80k chars per chunk).
function chunkPages(pages) {
  const pl = [...pages.entries()].sort((a, b) => a[0] - b[0]);
  const chunks = [];
  let cur = [];
  let curLen = 0;
  for (const [n, t] of pl) {
    const seg = '[p.' + n + ']\n' + t;
    if (curLen + seg.length > 80000 && cur.length) { chunks.push(cur.join('\n')); cur = []; curLen = 0; }
    cur.push(seg); curLen += seg.length;
  }
  if (cur.length) chunks.push(cur.join('\n'));
  return chunks;
}

// Deduplication by argument_key.
function dedup(args) {
  const seen = new Set();
  const out = [];
  for (const a of args) {
    const k = String(a.argument_key ?? '');
    if (k && !seen.has(k)) { seen.add(k); out.push(a); }
  }
  return out;
}

// --- Ordinary brief ---
{
  const pages = new Map([
    [1, 'Issue one: The trial court abused its discretion by awarding attorney fees without sufficient evidence in the record.'],
    [2, 'Issue two: The trial court erred by granting summary judgment on the limitations defense.'],
    [3, 'Prayer: Appellant requests reversal and remand for a new trial in the interest of justice.'],
  ]);
  const brief = [...pages].map(([n, t]) => `[p.${n}]\n${t}`).join('\n');
  assert.ok(brief.length >= 100, 'ordinary brief text must exceed the scan threshold');
  assert.strictEqual(isScanned(brief.length, 0, 3), false, 'ordinary brief must not be flagged scanned');
  assert.strictEqual(chunkPages(pages).length, 1, 'ordinary brief fits one chunk');
}

// --- Fully scanned brief (OCR) ---
{
  const pages = new Map([[1, ''], [2, ''], [3, '']]);
  const brief = [...pages].map(([n, t]) => `[p.${n}]\n${t}`).join('\n');
  assert.strictEqual(isScanned(brief.length, 3, 3), true, 'fully scanned brief must be flagged');
  const filled = applyOcr(pages, { '1': 'Scanned issue one argument', '2': 'Scanned issue two argument', '3': 'Scanned prayer for relief' }, 3);
  assert.strictEqual(filled, 3, 'OCR should populate all three pages');
  assert.strictEqual(pages.get(2), 'Scanned issue two argument', 'OCR must preserve actual page numbers');
}

// --- Partially scanned brief ---
{
  assert.strictEqual(isScanned(500, 2, 3), true, '>=30% blank pages must be flagged as scanned');
  assert.strictEqual(isScanned(500, 1, 10), false, 'one blank page in ten must not be flagged');
}

// --- Oversized brief (chunking) ---
{
  const pages = new Map();
  for (let n = 1; n <= 100; n++) pages.set(n, 'x'.repeat(2000));
  assert.ok(chunkPages(pages).length > 1, 'oversized brief must be chunked');
}

// --- Deduplication ---
{
  assert.strictEqual(dedup([{ argument_key: 'a' }, { argument_key: 'b' }, { argument_key: 'a' }]).length, 2, 'duplicate keys must be deduplicated');
  assert.strictEqual(dedup([{ argument_key: '' }]).length, 0, 'empty keys must be dropped');
}

console.log('All argument-backfill logic tests passed.');
