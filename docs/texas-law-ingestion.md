# Texas statutory and procedural law ingestion (stage 1)

The official Texas Legislature website provides a machine-readable manifest of 31 legal collections (including the Texas Constitution), with ZIP archives containing chapter HTML. The official judiciary statewide rules page publishes 14 rule PDFs. No paid provider is required for this stage.

Run on a trusted machine with Python 3, curl, and Poppler (pdftotext):

    python3 scripts/collect-texas-law.py /path/to/texas-law-staging

The directory receives official source ZIPs and PDFs, a manifest, a complete JSONL export of chapter-level and PDF-level text, and SHA-256 checksums/counts. A successful run is a staged source snapshot, not a proof of statutory completeness or an import into Supabase. The collector refuses unexpected manifest structure, empty archives, corrupt ZIPs, non-PDF rule files and empty extracted text. For a verified prior download use --offline; the snapshot marks that mode explicitly.

## Initial verification, December 22, 2026

All 31 listed archives downloaded and passed ZIP validation; 4,993 HTML documents were extracted (82 Family Code, 494 Government Code, 18 Constitution). All 14 listed rule PDFs downloaded and were converted to text; total 5,007 staged documents. Verified sample markers: Family Code 153.001, Government Code 22.001, TRCP 11 and 166a, TRE 503 and 802. These are document counts, not section counts.

## Next stage before deployment

- Create separate versioned public-law records in Mio, without mixing court opinions or client matter data. Store official source URL, chapter/article/rule identifier, source hash, retrieval/verification time and source effective/amendment metadata when known.
- Parse and audit section boundaries against the HTML anchors; retain duplicate alternative versions and their effective dates rather than silently overwrite or declare them current. Preserve official rule PDFs and PDF page references; parse rule bodies separately from tables of contents and commentary.
- Validate scope against the official current-statute view; do not claim point-in-time correctness from filename or archive date. Verify coverage and flagged unusual chapter formats. Treat local rules/standing orders, administrative regulations and session laws as separate corpora.
- Add full-text search and exact citations with a verified-firm account boundary, using a separate authority-type filter in the existing Case Search experience; preserve the current opinion search API.
- Make ingestion resumable, service-role-only, atomic per collection; publish only complete validated versions. Test failure and rollback paths before running against production.
- Check official manifests and source hashes regularly; stage amendments for validation and keep prior snapshots. Schedule only after deployment is verified.

No existing opinion records or live database schema were changed by stage 1.
