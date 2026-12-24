# Case Search
Open **Case Search** in Mio's navigation. Both modes share the same court, decision-year, practice-area, opinion-type and sort filters. Blank Boolean search browses the entire filtered collection. Search syntax: AND, OR, NOT, parentheses, double-quoted phrases, and trailing prefix wildcard (*). Adjacent words are ANDed; NOT has highest precedence, then AND, then OR. Up to 12 expressions are intersected across the full database, not merely visible results. Remove a search step to broaden the result set. Date and relevance sorts are server-side and stable across pages.

AI Case Search converts the natural-language research question into a Boolean query then retrieves up to 12 filtered opinions for a grounded answer. The generated expression is visible and can be opened in Boolean Search to review all matching opinions. Existing Mio research-provider configuration and authorization rules apply; users should avoid sending confidential matter facts.

The opinion reader shows local text with search matches highlighted, offers next/previous match navigation, downloads a generated PDF or plain text, and links to the original source. PDF text uses a standard font; unsupported glyphs are replaced with '?' (plain-text download preserves original imported text). These are not official court PDFs. Citation navigation identifies possible common reporter-citation links between indexed opinions. It cannot determine positive/negative treatment, unreported docket citations, all alternative citations, or completeness; verify against official sources and a licensed citator. Practice areas are approximate text-term classifications, not curated metadata.

## Deployment
Apply only `supabase/migrations/20261222150000_mio_case_search.sql` to the appropriate Mio project after confirming the existing opinion-table migration is applied. It adds read-only, verified-firm-account RPCs and a reporter-citation index; it does not modify opinions or grant direct table access. Validate representative queries, empty filters, access denial for external accounts, year bounds, multi-step intersection, opinion opening, citation direction, and AI filtered results in a test environment before production deployment. The frontend and migration should ship together. No new Vercel function is needed.

## Unified legal-authority search

The shared document-type filter includes case opinions, statutes/codes, court rules, constitutional provisions, administrative rules and other public legal texts. Code/rule collection filters affect non-case texts; courts, decision year and opinion type affect cases only. Practice area and Boolean expressions affect all selected document types. Case Search maintains the same filtered collection in both search modes and the reader distinguishes case decisions from legal provisions.

The existing populated `public.mio_texas_legal_authorities` table is the source of truth. The unified search migration adds RPCs only; it does not recreate or alter the imported records. Existing authority fields are:
- `id` (stable citation ID), `jurisdiction`, `authority_type`, `code`, `section_number`, `title`, `citation`, `body`, `source_url`
- `hierarchy`, `status`, `effective_date`, `source_version_date`, `source_edition`, `source_sha256`
- `search_vector` (database full-text search)

Use the actual code abbreviations in collection filter values; the UI supplies their readable labels. In production 122,521 statutory records across 29 collections were confirmed on Dec. 23, 2026. Neither effective dates nor source-version dates are filled in for those records; the reader links to the official source and warns about unverified currency. Court-rule and constitutional records are still missing. Never store client documents here.
